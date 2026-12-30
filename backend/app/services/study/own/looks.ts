import { inflateRawSync } from 'node:zlib';
import { recordOf } from '@brigadasos/nadeshiko-shared/records';
import {
  type ImportedCard,
  type ImportedFile,
  type ImportedLook,
  type ImportedNoteType,
  type ImportSource,
  LOOK_FILE,
  type MissingFile,
} from '@brigadasos/nadeshiko-shared/studyImport';
import type { StudyLook } from '@brigadasos/nadeshiko-shared/studyApi';
import { NotFoundError } from '@app/errors';
import { type DeckFile, findOurs, namesOfOurs } from '@app/services/anki/deck/files';
import { lookPassFor } from '@app/services/anki/deck/pass';
import { readFile } from '@app/services/anki/deck/store';
import { kindCode, keyOfRow, type StudyCardRow } from '../cards';
import type { Db } from '../db';

/**
 * How the cards of a deck from a file looked in Anki. Its templates come once for each import, and what each note says once
 * for all of its cards. The browser puts them together, as Anki does.
 *
 * A card can have had several looks, one for each import that brought it: the last one is how it is now.
 */

const OF_NO_WORD = kindCode('card');

/** The names that the notes of an import give to files of the reader's, which are waited for from then on. A picture or a
 * sound that they took from a scene of ours is not one of theirs. */
async function nameFiles(
  db: Db,
  userId: number,
  batchId: string | number,
  files: readonly ImportedFile[],
  design: boolean,
): Promise<void> {
  const ours = await namesOfOurs(
    db,
    files.map(([name]) => name),
  );
  const theirs = [...new Map(files.filter(([name]) => !ours.has(name)))];
  if (theirs.length === 0) return;
  const [names, sizes] = [theirs.map(([name]) => name), theirs.map(([, size]) => size)];
  await db.query(
    `INSERT INTO "StudyLookFile" (user_id, name, size) SELECT $1, * FROM unnest($2::text[], $3::int[])
     ON CONFLICT DO NOTHING`,
    [userId, names, sizes],
  );
  await db.query(
    `INSERT INTO "StudyLookName" (batch_id, name, file_id, design)
     SELECT $2, f.name, f.id, $5 FROM unnest($3::text[], $4::int[]) AS v(name, size)
       JOIN "StudyLookFile" f ON f.user_id = $1 AND f.name = v.name AND f.size = v.size
     ON CONFLICT (batch_id, name) DO UPDATE SET design = "StudyLookName".design OR EXCLUDED.design`,
    [userId, batchId, names, sizes, design],
  );
}

/** The kinds of note of an import, when it begins. */
export async function addNoteTypes(
  db: Db,
  userId: number,
  batchId: string,
  types: readonly ImportedNoteType[],
): Promise<void> {
  if (types.length === 0) return;
  await db.query(
    `INSERT INTO "StudyNoteType" (batch_id, place, name, data, files)
     SELECT $1, n - 1, name, data, files
       FROM unnest($2::text[], $3::text[], $4::jsonb[]) WITH ORDINALITY AS v(name, data, files, n)`,
    [
      batchId,
      types.map(({ name }) => name),
      types.map(({ data }) => data),
      types.map(({ files = [] }) => JSON.stringify(files)),
    ],
  );
  await nameFiles(
    db,
    userId,
    batchId,
    types.flatMap(({ files = [] }) => files),
    true,
  );
}

/** What the notes of these cards say, as they arrive. The same one twice is kept once. */
export async function addNotes(
  db: Db,
  userId: number,
  batchId: number,
  cards: ReadonlyArray<Pick<ImportedCard, 'look'>>,
): Promise<void> {
  const told = cards.flatMap(({ look }) => (look?.text ? [{ ...look, text: look.text }] : []));
  const notes = [...new Map(told.map((look) => [look.note, look])).values()];
  if (notes.length === 0) return;
  await db.query(
    `INSERT INTO "StudyOwnNote" (batch_id, type_id, note, title, data, files)
     SELECT $1, t.id, v.note, v.title, v.data, v.files
       FROM unnest($2::smallint[], $3::bigint[], $4::text[], $5::text[], $6::jsonb[]) AS v(place, note, title, data, files)
       JOIN "StudyNoteType" t ON t.batch_id = $1 AND t.place = v.place
     ON CONFLICT (batch_id, note) DO UPDATE
       SET type_id = EXCLUDED.type_id, title = EXCLUDED.title, data = EXCLUDED.data, files = EXCLUDED.files`,
    [
      batchId,
      notes.map(({ type }) => type),
      notes.map(({ note }) => note),
      notes.map(({ text }) => text.title ?? null),
      notes.map(({ text }) => text.data),
      notes.map(({ text }) => JSON.stringify(text.files ?? [])),
    ],
  );
  await nameFiles(
    db,
    userId,
    batchId,
    notes.flatMap(({ text }) => text.files ?? []),
    false,
  );
}

/** Once all the cards are here: one whose note never came, or came without its templates, has nothing to look like.
 * NOT IN, and not NOT EXISTS: Postgres knows nothing yet of rows this new, and would set every card against every note. */
export async function dropLostLooks(db: Db, batchId: number): Promise<void> {
  await db.query(
    `UPDATE "StudyImportRow" r SET data = r.data - 'look'
      WHERE r.batch_id = $1 AND r.data ? 'look' AND (r.data->'look'->>'note')::bigint NOT IN (
        SELECT n.note FROM "StudyOwnNote" n WHERE n.batch_id = $1)`,
    [batchId],
  );
}

/** With a card as `c`: how it is now, as `l`, and the note that says it, as `n`. */
const LATEST = `JOIN LATERAL (
    SELECT * FROM "StudyCardLook" WHERE card_id = c.id ORDER BY note_id DESC LIMIT 1
  ) l ON true JOIN "StudyOwnNote" n ON n.id = l.note_id`;

/** With a card as `c`: what the note of one of no word says first. Null for any other card. */
export const TITLE_SQL = `(CASE WHEN c.kind = ${OF_NO_WORD} THEN (
  SELECT n.title FROM "StudyCardLook" l JOIN "StudyOwnNote" n ON n.id = l.note_id
   WHERE l.card_id = c.id ORDER BY l.note_id DESC LIMIT 1) END)`;

/** Which of these cards came with a look of their own, and what the notes of those are called. */
export async function loadTitles(db: Db, cardIds: readonly string[]): Promise<Map<string, string>> {
  if (cardIds.length === 0) return new Map();
  const rows: Array<{ id: string; title: string }> = await db.query(
    `SELECT c.id, COALESCE(n.title, '') AS title FROM "StudyCard" c ${LATEST} WHERE c.id = ANY($1::bigint[])`,
    [cardIds],
  );
  return new Map(rows.map(({ id, title }) => [id, title]));
}

/** The decks of a reader with some card that came with a look. */
export async function decksWithLooks(db: Db, userId: number): Promise<Set<number>> {
  const rows: Array<{ id: number }> = await db.query(
    `SELECT d.id FROM "StudyDeck" d WHERE d.user_id = $1 AND d.removed_at IS NULL
        AND EXISTS (SELECT 1 FROM "StudyBatch" b JOIN "StudyNoteType" t ON t.batch_id = b.id WHERE b.user_id = $1)
        AND EXISTS (SELECT 1 FROM "StudyCard" c JOIN "StudyCardLook" l ON l.card_id = c.id
                     WHERE c.deck_id = d.id AND c.removed_at IS NULL)`,
    [userId],
  );
  return new Set(rows.map(({ id }) => id));
}

/** The card of a note in Anki, by its place among those of the note. */
export const placeOfLook = ({ note, ord }: Pick<ImportedLook, 'note' | 'ord'>): string => `${note}.${ord}`;

/** Where the cards of these notes are here, by their keys: the reader may have given one to another word since. */
export async function cardsOfNotes(db: Db, userId: number, notes: readonly number[]): Promise<Map<string, string>> {
  if (notes.length === 0) return new Map();
  const rows: Array<Pick<StudyCardRow, 'word_id' | 'reading' | 'kind'> & { note: number; ord: number }> =
    await db.query(
      `SELECT n.note::float8 AS note, l.ord, c.word_id, c.reading, c.kind
         FROM "StudyBatch" b JOIN "StudyOwnNote" its ON its.batch_id = b.id AND its.note = ANY($2::bigint[])
         JOIN "StudyCardLook" had ON had.note_id = its.id JOIN "StudyCard" c ON c.id = had.card_id ${LATEST}
        WHERE b.user_id = $1 AND b.kind = 'import' AND n.note = its.note
        ORDER BY c.removed_at IS NOT NULL DESC, c.id`,
      [userId, notes],
    );
  return new Map(rows.map((row) => [placeOfLook(row), keyOfRow(row)]));
}

/** Gives these cards the look that an import brings for them. A backup changes none that has one. */
export async function bringLooks(
  db: Db,
  { id, summary }: { id: string; summary: { source: ImportSource } },
  cards: ReadonlyArray<{ cardId: string; look: ImportedLook }>,
): Promise<void> {
  if (cards.length === 0) return;
  await db.query(
    `INSERT INTO "StudyCardLook" (card_id, note_id, ord, deck)
     SELECT v.card_id, n.id, v.ord, v.deck
       FROM unnest($2::bigint[], $3::bigint[], $4::smallint[], $5::text[]) AS v(card_id, note, ord, deck)
       JOIN "StudyOwnNote" n ON n.batch_id = $1 AND n.note = v.note
      WHERE NOT $6 OR NOT EXISTS (SELECT 1 FROM "StudyCardLook" l WHERE l.card_id = v.card_id)
     ON CONFLICT DO NOTHING`,
    [
      id,
      cards.map(({ cardId }) => cardId),
      cards.map(({ look }) => look.note),
      cards.map(({ look }) => look.ord),
      cards.map(({ look }) => look.deck ?? null),
      summary.source === 'nadeshiko',
    ],
  );
}

/** Takes back the looks that an import gave to the cards that stay, but for those that are of a later one now. One of no
 * word keeps its own when it has no other: there would be nothing to show of it. */
export async function takeBackLooks(db: Db, batchId: number, but: readonly string[]): Promise<void> {
  await db.query(
    `DELETE FROM "StudyCardLook" l USING "StudyOwnNote" n, "StudyCard" c
      WHERE n.id = l.note_id AND c.id = l.card_id AND n.batch_id = $1 AND c.id <> ALL($2::bigint[])
        AND (c.kind <> ${OF_NO_WORD}
             OR EXISTS (SELECT 1 FROM "StudyCardLook" o WHERE o.card_id = c.id AND o.note_id <> l.note_id))`,
    [batchId, but],
  );
}

/** How these cards look, by card, with what their notes are called. Only what the browser needs to draw them: the templates
 * come apart, once. */
export async function loadLooks(
  db: Db,
  cardIds: readonly string[],
): Promise<Map<string, { title: string; look: StudyLook }>> {
  if (cardIds.length === 0) return new Map();
  const rows: Array<Omit<StudyLook, 'pass'> & { id: string; title: string; batch: number }> = await db.query(
    `SELECT c.id, n.type_id AS type, n.note::float8 AS note, l.ord, COALESCE(l.deck, '') AS deck, n.data,
            COALESCE(n.title, '') AS title, n.batch_id::float8 AS batch
       FROM "StudyCard" c ${LATEST} WHERE c.id = ANY($1::bigint[])`,
    [cardIds],
  );
  return new Map(
    rows.map(({ id, title, batch, ...look }) => [id, { title, look: { ...look, pass: lookPassFor(batch) } }]),
  );
}

/** How these cards look, by card, with all that their notes say: for a backup, that an import brings back. `type` is the
 * number that a kind of note has here. */
export async function exportLooks(db: Db, cardIds: readonly string[]): Promise<Map<string, ImportedLook>> {
  if (cardIds.length === 0) return new Map();
  const rows: Array<ImportedLook & { id: string }> = await db.query(
    `SELECT c.id, n.type_id AS type, n.note::float8 AS note, l.ord, l.deck,
            jsonb_strip_nulls(jsonb_build_object('title', n.title, 'data', n.data, 'files', n.files)) AS text
       FROM "StudyCard" c ${LATEST} WHERE c.id = ANY($1::bigint[])`,
    [cardIds],
  );
  return new Map(rows.map(({ id, ...look }) => [id, look]));
}
/** With a card as `c`: letters of what `exportLooks` says of it. */
export const LOOK_CHARS = `COALESCE((
  SELECT octet_length(n.data) FROM "StudyCardLook" l JOIN "StudyOwnNote" n ON n.id = l.note_id
   WHERE l.card_id = c.id ORDER BY l.note_id DESC LIMIT 1), 0)`;

/** A kind of note of the reader's, as it came. It never changes. */
export async function findNoteType(db: Db, userId: number, id: number): Promise<ImportedNoteType> {
  const [type]: ImportedNoteType[] = await db.query(
    `SELECT t.name, t.data, t.files FROM "StudyNoteType" t JOIN "StudyBatch" b ON b.id = t.batch_id
      WHERE t.id = $2 AND b.user_id = $1`,
    [userId, id],
  );
  if (!type) throw new NotFoundError('Kind of note not found');
  return type;
}

/** What a reader's browser packed, which can be anything: null when it is no JSON, or more than this many bytes. */
function openText(packed: string, most: number): unknown {
  try {
    const text = packed.slice(1);
    const isWhole = packed[0] === 't';
    const json = isWhole ? text : inflateRawSync(Buffer.from(text, 'base64'), { maxOutputLength: most }).toString();
    return json.length <= most ? JSON.parse(json) : null;
  } catch {
    return null;
  }
}

const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

/** What the note of a card says, for a person to read. */
export type ReadNote = Pick<ImportedLook, 'note' | 'ord' | 'deck'> & {
  kind: string;
  fields: Record<string, unknown>;
  tags: unknown;
};

/** Reads what the notes of these looks say, field by field, until they are `room` letters in all. From there on, null. */
export function noteReader(db: Db, userId: number, room: number): (look: ImportedLook) => Promise<ReadNote | null> {
  const kinds = new Map<number, { name: string; fields: string[] }>();
  let left = room;
  return async ({ type, note, ord, deck, text }) => {
    let kind = kinds.get(type);
    if (!kind) {
      const { name, data } = await findNoteType(db, userId, type);
      const fields = listOf(recordOf(openText(data, room)).fields);
      kind = { name, fields: fields.map((field) => String(recordOf(field).name)) };
      kinds.set(type, kind);
    }
    const said = recordOf(text && left > 0 ? openText(text.data, left) : null);
    if (!Array.isArray(said.fields)) return null;
    const { tags = '' } = said;
    const fields = Object.fromEntries(
      listOf(said.fields).map((value, at) => [kind.fields[at] ?? String(at + 1), value]),
    );
    left -= JSON.stringify(fields).length;
    return { kind: kind.name, note, ord, deck, fields, tags };
  };
}

/** A file by the name that the notes of an import give it, or null. */
export async function findLookFile(db: Db, batchId: number, name: string): Promise<DeckFile | null> {
  const [file]: Array<{ size: number; type: string; key: string }> = await db.query(
    `SELECT f.bytes AS size, f.type, f.key FROM "StudyLookName" l JOIN "StudyLookFile" f ON f.id = l.file_id
      WHERE l.batch_id = $1 AND l.name = $2 AND f.key IS NOT NULL`,
    [batchId, name],
  );
  if (!file) return findOurs(db, name);
  const { size, type, key } = file;
  return { size, type, tag: key.slice(key.indexOf('/') + 1), read: (range) => readFile(key, range) };
}

/** Some import that has begun to bring its cards in needs this file of a look. */
export const isNeeded = (file: string): string => `EXISTS (
  SELECT 1 FROM "StudyLookName" named JOIN "StudyBatch" b ON b.id = named.batch_id
   WHERE named.file_id = ${file}.id AND b.before IS NOT NULL AND b.undone_at IS NULL)`;

/** With a file of a card of its own as `f`, the one that the look of its cards brings: they are the same. */
export const SAME_IN_LOOK = 'l.user_id = f.user_id AND l.name = f.name AND l.size = f.size';
/** With such a file as `f`: where it is in the store, whichever of the two brought it. */
export const KEY_OF_OWN = `COALESCE(f.key, (SELECT l.key FROM "StudyLookFile" l WHERE ${SAME_IN_LOOK}))`;

/** Bytes that the files of reader `$1` take. */
export const BYTES_HERE = `(SELECT COALESCE(sum(bytes), 0) FROM (
  SELECT bytes FROM "StudyOwnFile" WHERE user_id = $1 UNION ALL SELECT bytes FROM "StudyLookFile" WHERE user_id = $1) here)`;

/** The ones that have yet to come: those of the templates first, and then in the order of the cards. */
export async function missingLookFiles(db: Db, userId: number): Promise<MissingFile[]> {
  const rows: Array<{ id: number; name: string; size: number }> = await db.query(
    `SELECT f.id, f.name, f.size FROM "StudyLookFile" f
      WHERE f.user_id = $1 AND f.key IS NULL AND ${isNeeded('f')}
      ORDER BY EXISTS (SELECT 1 FROM "StudyLookName" l WHERE l.file_id = f.id AND l.design) DESC, f.id`,
    [userId],
  );
  return rows.map(({ id, name, size }) => [id, LOOK_FILE, name, size]);
}

/** What the look of the cards of an import still needs from the reader. */
export async function countLookFiles(
  db: Db,
  batchId: string,
): Promise<{ pictures: number; sounds: number; bytes: number }> {
  const [count = { pictures: 0, sounds: 0, bytes: 0 }] = await db.query(
    String.raw`SELECT count(*) FILTER (WHERE f.name ~* '\.(jpe?g|jfif|png|gif|webp|avif|bmp|svg)$')::int AS pictures,
            count(*) FILTER (WHERE f.name ~* '\.(mp3|m4a|aac|wav|flac|og[ga]|opus|spx|3gp)$')::int AS sounds,
            COALESCE(sum(f.size), 0)::float8 AS bytes
       FROM "StudyLookName" l JOIN "StudyLookFile" f ON f.id = l.file_id WHERE l.batch_id = $1 AND f.key IS NULL`,
    [batchId],
  );
  return count;
}

/** The reader wants none of the pictures and sounds of an import. What its templates need comes anyway. */
export async function withoutNoteFiles(db: Db, batchId: number): Promise<void> {
  await db.query('DELETE FROM "StudyLookName" WHERE batch_id = $1 AND NOT design', [batchId]);
}

/** Deletes the pictures and sounds of all the reader's looks, and with them how the cards of a word looked, which show ours
 * from now on. The others go on with their text. */
export async function deleteLookFiles(db: Db, userId: number): Promise<void> {
  await db.query(
    `DELETE FROM "StudyCardLook" l USING "StudyCard" c
      WHERE c.id = l.card_id AND c.user_id = $1 AND c.kind <> ${OF_NO_WORD}`,
    [userId],
  );
  await db.query(
    `DELETE FROM "StudyLookFile" f
      WHERE f.user_id = $1 AND NOT EXISTS (SELECT 1 FROM "StudyLookName" l WHERE l.file_id = f.id AND l.design)`,
    [userId],
  );
  await clearLooks(db, userId);
}

/** With an import as `b`: nothing more comes with it. */
const IS_OVER = `b.kind = 'import' AND b.status IN ('done', 'cancelled', 'undone')`;

/** Deletes what no card has any more, of one reader or of all of them: notes, then their templates, and then the files that
 * only they named. */
export async function clearLooks(db: Db, userId: number | null = null): Promise<void> {
  const imports = `(SELECT b.id FROM "StudyBatch" b WHERE ($1::int IS NULL OR b.user_id = $1) AND ${IS_OVER})`;
  for (const [table, isUsed] of [
    ['StudyOwnNote', 'SELECT 1 FROM "StudyCardLook" l WHERE l.note_id = o.id'],
    ['StudyNoteType', 'SELECT 1 FROM "StudyOwnNote" n WHERE n.type_id = o.id'],
    ['StudyLookName', 'SELECT 1 FROM "StudyNoteType" t WHERE t.batch_id = o.batch_id'],
  ]) {
    await db.query(`DELETE FROM "${table}" o WHERE o.batch_id IN ${imports} AND NOT EXISTS (${isUsed})`, [userId]);
  }
  // One can be on its way with the import that is coming now.
  await db.query(
    `DELETE FROM "StudyLookFile" l WHERE ($1::int IS NULL OR l.user_id = $1)
        AND NOT EXISTS (SELECT 1 FROM "StudyLookName" n WHERE n.file_id = l.id)
        AND NOT EXISTS (SELECT 1 FROM "StudyOwnFile" f WHERE ${SAME_IN_LOOK} AND f.key IS NULL)
        AND NOT EXISTS (SELECT 1 FROM "StudyBatch" b WHERE b.user_id = l.user_id AND b.kind = 'import'
                           AND b.status = 'receiving' AND b.updated_at > now() - interval '1 day')`,
    [userId],
  );
}

/** Every night: how the cards that were deleted a month ago looked, and what a later import took the place of by then. */
export async function cleanLooks(db: Db): Promise<void> {
  await db.query(
    `DELETE FROM "StudyCardLook" l USING "StudyCard" c
      WHERE c.id = l.card_id AND (c.removed_at < now() - interval '30 days' OR EXISTS (
        SELECT 1 FROM "StudyCardLook" later JOIN "StudyOwnNote" n ON n.id = later.note_id
          JOIN "StudyBatch" b ON b.id = n.batch_id
         WHERE later.card_id = c.id AND later.note_id > l.note_id
           AND b.status = 'done' AND b.updated_at < now() - interval '30 days'))`,
  );
  await clearLooks(db);
}
