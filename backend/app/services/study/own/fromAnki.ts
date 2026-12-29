import { setImmediate } from 'node:timers/promises';
import type { DataSource } from 'typeorm';
import type {
  AddonKept,
  AddonKeptDone,
  AddonKeptNotes,
  AnkiKeptDeck,
  KeptFile,
} from '@brigadasos/nadeshiko-shared/ankiKept';
import { wordOf } from '@brigadasos/nadeshiko-shared/ankiCards';
import { filesOfNote, MOST_NOTES, sceneReader, type SizeOf } from '@brigadasos/nadeshiko-shared/ankiScenes';
import { meaningField, textsReader } from '@brigadasos/nadeshiko-shared/ankiTexts';
import { type ImportedScene, MAX_OWN_FILES_BYTES } from '@brigadasos/nadeshiko-shared/studyImport';
import { NotFoundError } from '@app/errors';
import { changeStudy, type Db } from '../db';
import { type CardTexts, countChanged, fillCards, putOn, textsWith } from '../import/fill';
import { bringScenes, lackingScenes } from './bring';

/**
 * What the cards of a deck that left the reader's Anki had of their own there: what their words mean and what was noted
 * about them, their sentences, pictures and sounds. The deck leaves at once, with what the site has of it, and this comes
 * whenever that Anki is open: first the notes, which say what each card has, and then its files. It can be cut anywhere.
 * Until a card has its own, it shows a scene and a meaning of ours.
 */

/** With an import as `b`: it has a deck that left, and nobody has taken it back. */
const IS_KEPT = `b.kind = 'import' AND b.status = 'done' AND b.summary ? 'leaves'`;
/** With a file as `f`: it comes from their Anki, and not from something that they have to choose again. */
export const COMES_FROM_ANKI = `EXISTS (
  SELECT 1 FROM "StudyOwnScene" o JOIN "StudyBatch" b ON b.id = o.batch_id WHERE o.card_id = f.card_id AND ${IS_KEPT})`;

/** The notes that have yet to come, as `k`, and the files. $1 is the reader. */
const NOTES = `"AnkiKeptCard" k JOIN "StudyBatch" b ON b.id = k.batch_id AND ${IS_KEPT}
  JOIN "StudyCard" c ON c.id = k.card_id AND c.removed_at IS NULL WHERE k.user_id = $1`;
const FILES = `"StudyOwnFile" f JOIN "StudyOwnScene" o ON o.card_id = f.card_id
  JOIN "StudyBatch" b ON b.id = o.batch_id AND ${IS_KEPT}
  JOIN "StudyCard" c ON c.id = f.card_id AND c.removed_at IS NULL WHERE f.user_id = $1 AND f.key IS NULL`;
/** Whether there is room for a file. */
const FITS = `f.size <= ${MAX_OWN_FILES_BYTES} - (
  SELECT COALESCE(sum(bytes), 0) FROM "StudyOwnFile" WHERE user_id = $1 AND key IS NOT NULL)`;

/** When a deck leaves, while the site still knows which cards it had: from now on their notes are waited for. */
export async function awaitNotes(db: Db, userId: number, batch: string, ankiDeck: number): Promise<void> {
  await db.query(
    `INSERT INTO "AnkiKeptCard" (batch_id, card, card_id, user_id)
     SELECT DISTINCT ON (e.card_id) $2::bigint, e.card_id, c.id, $1::int
       FROM "AnkiEntry" e JOIN "StudyCard" c ON c.user_id = $1 AND c.word_id = e.word_id AND c.kind = 0
      WHERE e.deck_id = $3 AND e.main AND c.removed_at IS NULL
        AND (c.meaning IS NULL
             OR NOT EXISTS (SELECT 1 FROM "StudyOwnFile" f WHERE f.card_id = c.id AND f.key IS NOT NULL))
      ORDER BY e.card_id, c.reading = e.reading DESC, c.id
     ON CONFLICT DO NOTHING`,
    [userId, batch, ankiDeck],
  );
}

/** How much there is to come, for the add-on to know whether to ask. */
export async function countKept(db: Db, userId: number): Promise<number> {
  const [row]: Array<{ count: number }> = await db.query(
    `SELECT ((SELECT count(*) FROM ${NOTES}) + (SELECT count(*) FROM ${FILES} AND ${FITS}))::int AS count`,
    [userId],
  );
  return row?.count ?? 0;
}

export async function keptWanted(db: Db, userId: number): Promise<AddonKept> {
  const decks: AddonKept['decks'] = await db.query(
    `SELECT k.batch_id::int AS id, array_agg(k.card::float8 ORDER BY k.card) AS cards FROM ${NOTES}
      GROUP BY k.batch_id ORDER BY k.batch_id`,
    [userId],
  );
  // One that is on too many notes is not known until all of them are here.
  const files: Array<{ card: number; file: number; name: string; size: number; deck: number }> = await db.query(
    `SELECT f.card_id::float8 AS card, f.file, f.name, f.size, o.batch_id::int AS deck FROM ${FILES} AND ${FITS}
        AND o.batch_id <> ALL($2::bigint[])
      ORDER BY c.suspended_at IS NOT NULL, c.state = 0, c.due_at, c.id, f.file`,
    [userId, decks.map(({ id }) => id)],
  );
  return { decks, files: files.map(({ card, file, name, size, deck }): KeptFile => [card, file, name, size, deck]) };
}

/** Notes that are read before anybody else has a turn. */
const AT_ONCE = 20;

/** Takes what some notes have. One that names files and has none of them here waits for an Anki that does, but for what it
 * says, which comes at once. */
export async function takeNotes(dataSource: DataSource, userId: number, sent: AddonKeptNotes): Promise<void> {
  const { deck, word: wordAt, notes } = sent;
  const sizes = new Map(sent.files);
  const sizeOf: SizeOf = (name) => sizes.get(name);
  const meaningAt = meaningField(sent, wordAt);
  const sceneOf = sceneReader(sent, wordAt, meaningAt);
  const textsOf = textsReader(sent.fields, meaningAt);
  const read = new Map<number, { texts: CardTexts; scene: ImportedScene | undefined; isLacking: boolean }>();
  for (const [n, { card, guid, fields }] of notes.entries()) {
    if (n % AT_ONCE === 0) await setImmediate();
    const { word } = wordOf(fields[wordAt] ?? '');
    const scene = sceneOf(fields, word, filesOfNote(guid, sizeOf));
    const isLacking =
      !scene &&
      sceneOf(
        fields,
        word,
        filesOfNote(guid, () => 0),
      ) !== undefined;
    const { meaning = null, note = null } = textsOf(fields, word, guid);
    read.set(card, { texts: { meaning, note }, scene, isLacking });
  }

  await changeStudy(dataSource, userId, async (db) => {
    // The ones that are no longer waited for change nothing.
    const waiting: Array<{ card: number; cardId: string } & CardTexts> = await db.query(
      `SELECT k.card::float8 AS card, k.card_id AS "cardId", c.meaning, c.note
         FROM ${NOTES} AND k.batch_id = $2 AND k.card = ANY($3::bigint[]) ORDER BY k.card`,
      [userId, deck, [...read.keys()]],
    );
    // Several cards can have been of one word, and come at different times: what they say goes together, and the first
    // scene stays.
    const coming = new Map<string, ImportedScene>();
    const said = new Map<string, { here: CardTexts; texts: CardTexts[] }>();
    for (const { card, cardId, ...here } of waiting) {
      const { scene, texts } = read.get(card) ?? {};
      if (scene && !coming.has(cardId)) coming.set(cardId, scene);
      if (texts) said.set(cardId, { here, texts: [...(said.get(cardId)?.texts ?? []), texts] });
    }
    const put = await putOn(db, String(deck), [...said.keys()]);
    await fillCards(
      db,
      String(deck),
      [...said].flatMap(([id, { here, texts }]) => {
        const already = put.filter(([cardId]) => cardId === id);
        const all = textsWith(here, texts, already);
        const row = { id, ...here, removed_at: null, deck_id: null };
        return countChanged(here, all) > 0 ? [{ row, texts: all, back: false, deck: null }] : [];
      }),
    );
    const lacking = await lackingScenes(
      db,
      [...coming].map(([cardId, scene]) => ({ cardId, scene })),
      deck,
    );
    await bringScenes(db, { user_id: userId, id: String(deck) }, lacking);
    await db.query('DELETE FROM "AnkiKeptCard" WHERE user_id = $1 AND batch_id = $2 AND card = ANY($3::bigint[])', [
      userId,
      deck,
      waiting.flatMap(({ card }) => (read.get(card)?.isLacking ? [] : card)),
    ]);
  });
}

/** The end of the notes of a deck. What is on so many of them that it is about none goes. */
export async function endNotes(dataSource: DataSource, userId: number, { deck, gone }: AddonKeptDone): Promise<void> {
  await changeStudy(dataSource, userId, async (db) => {
    // An Anki that had the files of some of them would have had those of the rest.
    await db.query(
      `DELETE FROM "AnkiKeptCard" k WHERE k.user_id = $1 AND k.batch_id = $2
          AND (k.card = ANY($3::bigint[]) OR EXISTS (SELECT 1 FROM "StudyOwnScene" o WHERE o.batch_id = k.batch_id))`,
      [userId, deck, gone],
    );
    await db.query(
      `WITH own AS (SELECT f.card_id, f.file, f.name FROM "StudyOwnFile" f JOIN "StudyOwnScene" o ON o.card_id = f.card_id
                     WHERE f.user_id = $1 AND o.batch_id = $2)
       DELETE FROM "StudyOwnFile" f USING own WHERE f.card_id = own.card_id AND f.file = own.file
          AND own.name IN (SELECT name FROM own GROUP BY name HAVING count(DISTINCT card_id) > ${MOST_NOTES})`,
      [userId, deck],
    );
  });
}

/** What is still to come of each deck, for its reader. */
export async function keptDecks(db: Db, userId: number): Promise<AnkiKeptDeck[]> {
  const rows: Array<{ id: number; deck: number; notes: boolean; missing: number; fits: boolean }> = await db.query(
    `WITH notes AS (SELECT DISTINCT k.batch_id AS id FROM ${NOTES}),
          files AS (SELECT o.batch_id AS id, count(*)::int AS missing, bool_or(${FITS}) AS fits FROM ${FILES} GROUP BY 1)
     SELECT id::int, (b.summary->>'into')::int AS deck, notes.id IS NOT NULL AS notes,
            COALESCE(files.missing, 0) AS missing, COALESCE(files.fits, true) AS fits
       FROM notes FULL JOIN files USING (id) JOIN "StudyBatch" b USING (id) ORDER BY id`,
    [userId],
  );
  const here: Array<{ id: number; count: number }> =
    rows.length === 0
      ? []
      : await db.query(
          `SELECT o.batch_id::int AS id, count(f.key)::int AS count
             FROM "StudyOwnScene" o JOIN "StudyOwnFile" f ON f.card_id = o.card_id
            WHERE o.batch_id = ANY($1::bigint[]) GROUP BY 1`,
          [rows.map(({ id }) => id)],
        );
  const counts = new Map(here.map(({ id, count }) => [id, count]));
  return rows.map(({ id, deck, notes, missing, fits }) => {
    const count = counts.get(id) ?? 0;
    return { id, deck, files: notes ? null : { here: count, all: count + missing }, full: !notes && !fits };
  });
}

/** Nothing more of a deck is waited for: what is here stays, and the other cards show scenes of ours. */
export async function stopWaiting(dataSource: DataSource, userId: number, batch: number): Promise<void> {
  await changeStudy(dataSource, userId, async (db) => {
    const [kept]: unknown[] = await db.query(
      `SELECT 1 FROM "StudyBatch" b WHERE b.user_id = $1 AND b.id = $2 AND ${IS_KEPT}`,
      [userId, batch],
    );
    if (!kept) throw new NotFoundError('Deck not found');
    await db.query('DELETE FROM "AnkiKeptCard" WHERE user_id = $1 AND batch_id = $2', [userId, batch]);
    await db.query(
      `DELETE FROM "StudyOwnFile" f USING "StudyOwnScene" o
        WHERE o.card_id = f.card_id AND o.batch_id = $2 AND f.user_id = $1 AND f.key IS NULL`,
      [userId, batch],
    );
  });
}
