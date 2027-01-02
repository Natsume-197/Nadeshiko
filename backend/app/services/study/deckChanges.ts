import type { DataSource } from 'typeorm';
import {
  type CountedSource,
  type CountedSources,
  type DeckSettings,
  type KanjiSelection,
  MAX_SOURCES,
  type SourceOptions,
  type StudySourceTarget,
  WORD_KINDS,
} from '@brigadasos/nadeshiko-shared/studyApi';
import { InvalidRequestError, NotFoundError } from '@app/errors';
import { chooseDeck, removeDeck } from '@app/services/anki/deck/choice';
import { hasPlus } from '@app/services/vocabulary/quota';
import type { CachedUserVocabulary } from '@app/services/vocabulary/types';
import type { StudyOrigin } from './cards';
import { changeStudy, type Db } from './db';
import { assertDeck, insertDeck } from './decks';
import { studiedNow, viewOfEpisodes, withEpisodes } from './episodes';
import { cardsOfAnkiDeck, clearForgotten, forgetDeck, rememberAt } from './forget';
import type { StudyReader } from './session';
import { chosenOptions, coveringAtHand, everyShare, optionsFor, wantedWords } from './sourceOptions';
import { findTarget, type SourceRef, sourceWords, wordStandings } from './sources';
import { clearLeftTexts } from './texts';
import { whatTheyUnderstand } from './unlock';

/**
 * What a reader does with their decks and with what gives them words. Nothing that is taken away is lost at once: it
 * waits a month with the moment it went, and comes back as it was.
 */

/** A source to add, with which of its words are wanted. Without options, all of them, or as it was when it is there. */
export interface AddedSource {
  target: StudySourceTarget;
  options: SourceOptions | null;
}

/** Whether two rows of sources, or one and what is asked for as `v`, point to the same. The name of a kanji selection is only its label: the same characters, unit
 * and skill are the same source. */
const isSame = (one: string, other: string): string =>
  [
    ...['kind', 'word_set_id', 'first', 'media_id', 'episode', 'collection_id', 'text_id'].map(
      (column) => `${one}.${column} IS NOT DISTINCT FROM ${other}.${column}`,
    ),
    `(${one}.kanji - 'name') IS NOT DISTINCT FROM (${other}.kanji - 'name')`,
  ].join(' AND ');

type FoundSource = SourceRef & { options: Partial<SourceOptions> | null };

/** What they point to, looked up before a change begins: it can take a while. */
async function findSources(
  dataSource: DataSource,
  userId: number,
  sources: readonly AddedSource[],
  preview = false,
): Promise<FoundSource[]> {
  const found: FoundSource[] = [];
  for (const { target, options } of sources) {
    found.push({
      ...(await findTarget(dataSource, userId, target, preview)),
      options: options && chosenOptions(options),
    });
  }
  return found;
}

/** Puts them after the ones the deck has, in this order. One that it had before comes back, with the cards it gave. */
async function giveSources(
  db: Db,
  userId: number,
  deckId: number,
  sources: readonly FoundSource[],
  plus: boolean,
): Promise<number[]> {
  const [used]: Array<{ count: number }> = await db.query(
    `SELECT count(*)::int AS count FROM "StudySource" s JOIN "StudyDeck" d ON d.id = s.deck_id AND d.removed_at IS NULL
      WHERE s.user_id = $1 AND s.removed_at IS NULL`,
    [userId],
  );
  const most = plus ? MAX_SOURCES.plus : MAX_SOURCES.free;
  if (sources.length > 0 && (used?.count ?? 0) + sources.length > most)
    throw new InvalidRequestError(`At most ${most} sources`);
  const ids: number[] = [];
  for (const source of sources) {
    const values = [
      userId,
      deckId,
      source.kind,
      source.word_set_id,
      source.first,
      source.media_id,
      source.episode,
      source.collection_id,
      source.text_id,
      source.options && JSON.stringify(source.options),
      source.kanji ? JSON.stringify(source.kanji) : null,
    ];
    const asked = `(SELECT $3::varchar AS kind, $4::int AS word_set_id, $5::int AS first, $6::int AS media_id,
                           $7::int AS episode, $8::int AS collection_id, $9::int AS text_id, $11::jsonb AS kanji) v`;
    const last = `(SELECT COALESCE(max(position), 0) + 1 FROM "StudySource" WHERE deck_id = $2 AND removed_at IS NULL)`;
    const [kept]: [Array<{ id: number }>, number] = await db.query(
      `UPDATE "StudySource" s
          SET active = true, options = COALESCE($10::jsonb, s.options), kanji = COALESCE($11::jsonb, s.kanji),
              removed_at = NULL,
              position = CASE WHEN s.removed_at IS NULL THEN s.position ELSE ${last} END
        WHERE s.id = (SELECT o.id FROM "StudySource" o, ${asked}
                       WHERE o.user_id = $1 AND o.deck_id = $2 AND ${isSame('o', 'v')}
                       ORDER BY o.removed_at DESC NULLS FIRST LIMIT 1)
       RETURNING s.id`,
      values,
    );
    const rows: Array<{ id: number }> =
      kept.length > 0
        ? kept
        : await db.query(
            `INSERT INTO "StudySource" (user_id, deck_id, kind, word_set_id, first, media_id, episode, collection_id,
                                        text_id, kanji, options, position)
             SELECT $1, $2, v.*, COALESCE($10::jsonb, '{}'), ${last} FROM ${asked} RETURNING id`,
            values,
          );
    ids.push(...rows.map(({ id }) => id));
  }
  return ids;
}

export async function createDeck(
  dataSource: DataSource,
  userId: number,
  deck: { name: string; settings: DeckSettings; sources: readonly AddedSource[] },
  plus = false,
): Promise<number> {
  const sources = await findSources(dataSource, userId, deck.sources);
  return changeStudy(dataSource, userId, async (db) => {
    const id = await insertDeck(db, userId, deck);
    await giveSources(db, userId, id, sources, plus);
    return id;
  });
}

/** `own` is what the deck decides for itself from now on, and `usual` what it leaves to the settings of the reader. */
export async function updateDeck(
  dataSource: DataSource,
  userId: number,
  id: number,
  { name = null, own, usual }: { name?: string | null; own: DeckSettings; usual: readonly string[] },
): Promise<void> {
  await changeStudy(dataSource, userId, async (db) => {
    await assertDeck(db, userId, id);
    await db.query(
      `UPDATE "StudyDeck" SET name = COALESCE($2, name), settings = (settings || $3::jsonb) - $4::text[] WHERE id = $1`,
      [id, name, JSON.stringify(own), usual],
    );
  });
}

/** The order in which the decks are shown and give their words: these first, then the rest as they were. */
export async function orderDecks(dataSource: DataSource, userId: number, ids: readonly number[]): Promise<void> {
  await changeStudy(dataSource, userId, async (db) => {
    await db.query(
      `UPDATE "StudyDeck" d SET position = v.n
         FROM (SELECT id, row_number() OVER (ORDER BY array_position($2::int[], id) NULLS LAST, position, id DESC) AS n
                 FROM "StudyDeck" WHERE user_id = $1 AND removed_at IS NULL) v
        WHERE d.id = v.id`,
      [userId, ids],
    );
  });
}

/**
 * Deletes a deck. Its cards go to another one, where they keep their dates, or stop with it: the words that they made
 * known stay known. The deck of their Anki that was in it goes on only there, and its name is what brings it back.
 * `lose` accepts that the answers to it that are not in Anki yet never get there, and `forget` clears its history too.
 */
export async function deleteDeck(
  dataSource: DataSource,
  userId: number,
  id: number,
  {
    moveTo,
    lose,
    forget = false,
    forgetKnown = false,
  }: { moveTo: number | null; lose: boolean; forget?: boolean; forgetKnown?: boolean },
): Promise<{ anki: string | null }> {
  await assertDeck(dataSource, userId, id);
  if (moveTo === id) throw new InvalidRequestError('Choose another deck for its cards');
  const [linked]: Array<{ id: number; name: string }> = await dataSource.query(
    `SELECT a.id, a.name FROM "StudyDeck" d JOIN "AnkiDeck" a ON a.id = d.anki_deck_id WHERE d.id = $1`,
    [id],
  );
  const inAnki = linked && forget ? await cardsOfAnkiDeck(dataSource, userId, linked.id) : [];
  if (linked) await removeDeck(dataSource, userId, linked.id, lose);
  await changeStudy(dataSource, userId, async (db) => {
    if (moveTo !== null) await assertDeck(db, userId, moveTo);
    if (forget) await forgetDeck(db, userId, id, linked ? { id: linked.id, cards: inAnki } : null);
    const [cards]: [Array<{ id: string }>, number] = await db.query(
      `UPDATE "StudyCard" SET deck_id = COALESCE($3::int, deck_id), removed_at = CASE WHEN $3::int IS NULL THEN now() END
        WHERE user_id = $1 AND deck_id = $2 AND removed_at IS NULL RETURNING id`,
      [userId, id, moveTo],
    );
    await db.query(`UPDATE "StudySource" SET removed_at = now() WHERE deck_id = $1 AND removed_at IS NULL`, [id]);
    await db.query(`UPDATE "StudyDeck" SET removed_at = now(), moved = $2::bigint[], forgot_known = $3 WHERE id = $1`, [
      id,
      moveTo === null ? null : cards.map((card) => card.id),
      moveTo === null && forgetKnown,
    ]);
  });
  return { anki: linked?.name ?? null };
}

/** Takes a deletion back: what went with the deck at that moment, its history too, and the cards that another one took from it then. `anki` is
 * the deck of their Anki that it had. */
export async function restoreDeck(
  dataSource: DataSource,
  userId: number,
  id: number,
  anki: string | null,
): Promise<void> {
  await changeStudy(dataSource, userId, async (db) => {
    const [deck]: Array<{ at: string; moved: string[] | null }> = await db.query(
      `SELECT removed_at::text AS at, moved FROM "StudyDeck" WHERE user_id = $1 AND id = $2 AND removed_at IS NOT NULL`,
      [userId, id],
    );
    if (!deck) throw new NotFoundError('Deck not found');
    await db.query(`UPDATE "StudyDeck" SET removed_at = NULL, moved = NULL, forgot_known = false WHERE id = $1`, [id]);
    await db.query(`UPDATE "StudySource" SET removed_at = NULL WHERE deck_id = $1 AND removed_at = $2::timestamptz`, [
      id,
      deck.at,
    ]);
    // To the millisecond: that is how an import that was taken back says when a card had gone.
    await db.query(
      `UPDATE "StudyCard" SET removed_at = NULL
        WHERE user_id = $1 AND deck_id = $2
          AND date_trunc('milliseconds', removed_at) = date_trunc('milliseconds', $3::timestamptz)`,
      [userId, id, deck.at],
    );
    await db.query(`UPDATE "StudyCard" SET deck_id = $2 WHERE user_id = $1 AND id = ANY($3::bigint[])`, [
      userId,
      id,
      deck.moved ?? [],
    ]);
    await rememberAt(db, userId, deck.at);
  });
  if (anki !== null) await chooseDeck(dataSource, userId, anki, id);
}

export async function addSources(
  dataSource: DataSource,
  userId: number,
  deckId: number,
  sources: readonly AddedSource[],
  plus = false,
): Promise<number[]> {
  const found = await findSources(dataSource, userId, sources);
  return changeStudy(dataSource, userId, async (db) => {
    await assertDeck(db, userId, deckId);
    return giveSources(db, userId, deckId, found, plus);
  });
}

/** Changes a source that is in a deck, or one that was taken away for as long as that deck is there. */
async function changeSource(
  dataSource: DataSource,
  userId: number,
  id: number,
  set: string,
  { which = 's.removed_at IS NULL', values = [] }: { which?: string; values?: readonly unknown[] } = {},
): Promise<void> {
  await changeStudy(dataSource, userId, async (db) => {
    const [rows]: [unknown[], number] = await db.query(
      `UPDATE "StudySource" s SET ${set} FROM "StudyDeck" d
        WHERE s.user_id = $1 AND s.id = $2 AND d.id = s.deck_id AND d.removed_at IS NULL AND ${which} RETURNING s.id`,
      [userId, id, ...values],
    );
    if (rows.length === 0) throw new NotFoundError('Study source not found');
  });
}

/** Stops a source or lets it go on, and changes which of its words are wanted. Of a course of kana, also whether they are
 * read, written or both: the cards it has given stay. */
export const updateSource = (
  dataSource: DataSource,
  userId: number,
  id: number,
  {
    active,
    options,
    skill = null,
  }: { active: boolean | null; options: SourceOptions | null; skill?: KanjiSelection['skill'] | null },
): Promise<void> =>
  changeSource(
    dataSource,
    userId,
    id,
    `active = COALESCE($3::boolean, s.active), options = COALESCE($4::jsonb, s.options),
     kanji = CASE WHEN $5::text IS NULL THEN s.kanji ELSE jsonb_set(s.kanji, '{skill}', to_jsonb($5::text)) END`,
    {
      which: `s.removed_at IS NULL AND ($5::text IS NULL OR s.kanji->>'unit' = 'kana')`,
      values: [active, options && JSON.stringify(chosenOptions(options)), skill],
    },
  );

/** The cards it gave stay in the deck. */
export const removeSource = (dataSource: DataSource, userId: number, id: number): Promise<void> =>
  changeSource(dataSource, userId, id, 'removed_at = now()');

/** Nothing to do when it was added again meanwhile. */
export const restoreSource = (dataSource: DataSource, userId: number, id: number): Promise<void> =>
  changeSource(
    dataSource,
    userId,
    id,
    `removed_at = CASE WHEN EXISTS (
       SELECT 1 FROM "StudySource" o WHERE o.deck_id = s.deck_id AND o.removed_at IS NULL AND ${isSame('o', 's')}
     ) THEN s.removed_at END`,
    { which: 'true' },
  );

/** The order in which the sources of a deck give their words: these first, then the rest as they were. */
export async function orderSources(
  dataSource: DataSource,
  userId: number,
  deckId: number,
  ids: readonly number[],
): Promise<void> {
  await changeStudy(dataSource, userId, async (db) => {
    await assertDeck(db, userId, deckId);
    await db.query(
      `UPDATE "StudySource" s SET position = v.n
         FROM (SELECT id, row_number() OVER (ORDER BY array_position($2::int[], id) NULLS LAST, position, id) AS n
                 FROM "StudySource" WHERE deck_id = $1 AND removed_at IS NULL) v
        WHERE s.id = v.id`,
      [deckId, ids],
    );
  });
}

/** How long a count waits for the sentences of a show that nobody has read yet. The reading goes on by itself, and the proxy
 * in front of us gives an answer 10 seconds at most. */
const COUNT_PATIENCE_MS = 2_500;

/** What some options leave of each source, and of all of them together. */
export async function countSources(
  db: DataSource,
  reader: StudyReader,
  vocabulary: CachedUserVocabulary,
  sources: ReadonlyArray<{ target: StudySourceTarget; options: SourceOptions }>,
): Promise<CountedSources> {
  const { id: userId } = reader;
  const [found, standing, plus] = await Promise.all([
    findSources(db, userId, sources, true).then((all) => withEpisodes(db, userId, all)),
    wordStandings(db, userId, vocabulary),
    hasPlus(reader),
  ]);
  const understand = whatTheyUnderstand(db, userId, vocabulary);
  const together = new Set<number>();
  const open = new Set<number>();
  const counted: CountedSource[] = [];
  for (const [i, asked] of sources.entries()) {
    const whole = optionsFor(plus, { ...(found[i] as (typeof found)[number]), options: asked.options });
    const source = studiedNow(whole);
    const { all, ids, practiceOf, ...read } = await wantedWords(db, userId, understand, source, COUNT_PATIENCE_MS);
    const kinds = Object.fromEntries(WORD_KINDS.map((kind) => [kind, 0])) as CountedSource['kinds'];
    for (const place of (await sourceWords(db, source)).kinds) kinds[WORD_KINDS[place] ?? 'other'] += 1;
    for (const id of ids) together.add(id);
    const how = ids.map((id) => {
      const stage = standing(id, practiceOf(id));
      if (stage === 'left') open.add(id);
      return stage;
    });
    const covering = read.covering ?? (read.waiting ? null : await coveringAtHand(db, userId, understand, source));
    const cover = covering?.order.total
      ? everyShare(covering, (id) => standing(id, practiceOf(id)) === 'left')
      : undefined;
    counted.push({
      all,
      total: ids.length,
      left: how.filter((one) => one === 'left').length,
      known: how.filter((one) => one === 'out' || one === 'known' || one === 'mature').length,
      kinds,
      understood: source.options.what === 'cover' ? (cover?.now ?? null) : null,
      ...(cover && { cover }),
      ...(read.waiting && { waiting: true as const }),
      ...viewOfEpisodes(whole),
    });
  }
  const left = open.size;
  return { sources: counted, total: together.size, left };
}

/** How the words that a reader saves one by one say where they were found. */
const SAVED: readonly StudyOrigin[] = ['word', 'scene', 'episode', 'collection'];

/** The deck for the words that a reader saves: the one they ask for, the one of the last word they saved, one that is there
 * only for that, or a new one with this name. */
export async function deckForSaved(
  db: Db,
  userId: number,
  asked: number | null,
  name: string,
): Promise<{ id: number; name: string }> {
  if (asked !== null) return { id: asked, name: await assertDeck(db, userId, asked) };
  const [found]: Array<{ id: number; name: string }> = await db.query(
    `(SELECT d.id, d.name FROM "StudyCard" c JOIN "StudyDeck" d ON d.id = c.deck_id AND d.removed_at IS NULL
       WHERE c.user_id = $1 AND c.added_from = ANY($2::text[]) AND c.removed_at IS NULL
       ORDER BY c.created_at DESC LIMIT 1)
     UNION ALL
     (SELECT d.id, d.name FROM "StudyDeck" d
       WHERE d.user_id = $1 AND d.removed_at IS NULL AND d.anki_deck_id IS NULL
         AND NOT EXISTS (SELECT 1 FROM "StudySource" s WHERE s.deck_id = d.id AND s.removed_at IS NULL)
       ORDER BY d.id DESC LIMIT 1)
     LIMIT 1`,
    [userId, SAVED],
  );
  return found ?? { id: await insertDeck(db, userId, { name }), name };
}

/** Clears away for good what was deleted a month ago. The cards of a deck that went with it stay taken out: they say what
 * the reader learned. */
export async function clearDeleted(db: Db): Promise<void> {
  const old = `removed_at < now() - interval '30 days'`;
  await db.query(`DELETE FROM "StudyDeck" WHERE ${old}`);
  await db.query(`DELETE FROM "StudySource" WHERE ${old}`);
  await clearForgotten(db);
  await clearLeftTexts(db);
}
