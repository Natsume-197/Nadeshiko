import { randomUUID } from 'node:crypto';
import type { Readable } from 'node:stream';
import type { DataSource } from 'typeorm';
import { type AnkiFileMark, MAX_DECK_FILE_BYTES, MAX_DECK_FILES_BYTES } from '@brigadasos/nadeshiko-shared/ankiDeck';
import { NotFoundError } from '@app/errors';
import type { SegmentStorage } from '@app/models/Segment';
import type { Db } from '@app/services/study/db';
import { getSegmentAudioUrl, getSegmentImageUrl } from '@lib/utils/storage';
import { logger } from '@config/log';
import { typeOfFile } from './fileType';
import { putFile, readFile, removeFile } from './store';
import { eachOf } from '@brigadasos/nadeshiko-shared/eachOf';

/** The pictures, sounds and fonts of a deck's cards, with the names they have in Anki, and what all the readers' files
 * go through to get to the store and out of it. */

/** Files of one deck, however small. */
const MAX_FILES = 100_000;
/** Files going to the store, or out of it, at the same time. */
const AT_ONCE = 8;
/** How long a file may take from here to the store. If it never becomes one of a deck, it is deleted after it. */
const UPLOAD_ROOM = '1 hour';

/** Names that the site gives to the picture and the sound of a scene. Since version 26 Anki writes them in lower case, so
 * they are looked for that way, which has an index of its own. */
const OURS = /^([\w-]{8,40})\.(webp|mp3)$/;

/** Which of these names are of scenes of ours, and of which one. They are served from where everybody's are. */
export async function namesOfOurs(db: Db, names: readonly string[]): Promise<Map<string, number>> {
  const scenes = new Map(
    names.flatMap((name) => [[name, OURS.exec(name)?.[1]?.toLowerCase() ?? '']] as const).filter(([, id]) => id),
  );
  if (scenes.size === 0) return new Map();
  const rows: Array<{ id: number; name: string }> = await db.query(
    `SELECT id, lower(public_id) AS name FROM "Segment" WHERE lower(public_id) = ANY($1::text[]) AND status = 'ACTIVE'`,
    [[...new Set(scenes.values())]],
  );
  const there = new Map(rows.map(({ id, name }) => [name, id]));
  return new Map([...scenes].flatMap(([name, scene]) => (there.has(scene) ? [[name, there.get(scene) ?? 0]] : [])));
}

/** The bytes there are for the files of a deck: those that the reader's other decks do not take. */
async function roomFor(db: Db, deckId: number): Promise<number> {
  const [row]: Array<{ bytes: number }> = await db.query(
    `SELECT COALESCE(sum(f.size), 0)::float8 AS bytes
       FROM "AnkiDeck" d JOIN "AnkiDeck" other ON other.user_id = d.user_id AND other.id <> d.id
       JOIN "AnkiFile" f ON f.deck_id = other.id
      WHERE d.id = $1`,
    [deckId],
  );
  return Math.max(0, MAX_DECK_FILES_BYTES - (row?.bytes ?? 0));
}

interface PlannedFiles {
  /** Names of the files that have to come. */
  missing: string[];
  /** How many there is no room for. */
  left: number;
}

/** Looks at which of the files that a deck needs are here. They come in the order of its days, and the ones past the
 * limit stay out. */
export async function planFiles(db: Db, deckId: number, files: readonly AnkiFileMark[]): Promise<PlannedFiles> {
  const ours = await namesOfOurs(
    db,
    files.map(([name]) => name),
  );
  const wanted = new Map<string, AnkiFileMark>();
  let room = await roomFor(db, deckId);
  let left = 0;
  for (const file of files) {
    const [name, size] = file;
    if (ours.has(name) || wanted.has(name) || size === 0) continue;
    if (size > Math.min(MAX_DECK_FILE_BYTES, room) || wanted.size >= MAX_FILES) left += 1;
    else {
      wanted.set(name, file);
      room -= size;
    }
  }

  const rows: Array<{ name: string; size: number; modified: string }> = await db.query(
    `SELECT name, size, modified FROM "AnkiFile" WHERE deck_id = $1`,
    [deckId],
  );
  // What no card names any more stays some days, in case it comes back, but not in the place of what they do name.
  const unused = rows.filter(({ name }) => !wanted.has(name));
  const names = [...wanted.keys()];
  if (unused.reduce((bytes, { size }) => bytes + size, 0) > room || unused.length + wanted.size > MAX_FILES) {
    await db.query(
      `DELETE FROM "AnkiFile" f WHERE deck_id = $1 AND NOT EXISTS (SELECT 1 FROM unnest($2::text[]) n WHERE n = f.name)`,
      [deckId, names],
    );
  }
  await db.query(
    `UPDATE "AnkiFile" SET used_at = now()
      WHERE deck_id = $1 AND used_at < now() - interval '1 day' AND name = ANY($2::text[])`,
    [deckId, names],
  );
  const here = new Map(rows.map((row) => [row.name, row]));
  const missing = [...wanted.values()].filter(([name, size, modified]) => {
    const row = here.get(name);
    return row?.size !== size || Number(row.modified) !== modified;
  });
  return { missing: missing.map(([name]) => name), left };
}

/** Takes files to the store. They are in the trash until the rows that name them take them out, so that none is left
 * there without one. */
export async function storeFiles(db: Db, files: ReadonlyArray<{ key: string; content: Uint8Array }>): Promise<void> {
  await db.query(
    `INSERT INTO "AnkiTrash" (key, after) SELECT key, now() + interval '${UPLOAD_ROOM}' FROM unnest($1::text[]) key`,
    [files.map(({ key }) => key)],
  );
  await eachOf(files, AT_ONCE, ({ key, content }) => putFile(key, content));
}

/** Keeps files of a deck, `bytes` being one after another. Another of the same name gives its place to the new one. */
export async function saveFiles(
  dataSource: DataSource,
  deckId: number,
  marks: readonly AnkiFileMark[],
  bytes: Buffer,
): Promise<void> {
  const [others]: Array<{ files: number; bytes: number }> = await dataSource.query(
    `SELECT count(*)::int AS files, COALESCE(sum(size), 0)::float8 AS bytes
       FROM "AnkiFile" WHERE deck_id = $1 AND name <> ALL($2::text[])`,
    [deckId, marks.map(([name]) => name)],
  );
  let places = MAX_FILES - (others?.files ?? 0);
  let room = (await roomFor(dataSource, deckId)) - (others?.bytes ?? 0);
  let from = 0;
  const files = marks.flatMap(([name, size, modified]) => {
    const content = bytes.subarray(from, from + size);
    from += size;
    if (size === 0 || size > room || places <= 0) return [];
    room -= size;
    places -= 1;
    return [{ name, size, modified, content, type: typeOfFile(name, content), key: `${deckId}/${randomUUID()}` }];
  });
  if (files.length === 0) return;

  await storeFiles(dataSource, files);
  await dataSource.transaction(async (db) => {
    const [deck]: unknown[] = await db.query(`SELECT 1 FROM "AnkiDeck" WHERE id = $1 FOR KEY SHARE`, [deckId]);
    if (!deck) throw new NotFoundError('The reader has removed this deck');
    await db.query(`DELETE FROM "AnkiFile" WHERE deck_id = $1 AND name = ANY($2::text[])`, [
      deckId,
      files.map(({ name }) => name),
    ]);
    await db.query(
      `WITH added AS (
         INSERT INTO "AnkiFile" (deck_id, name, size, modified, key, type)
         SELECT $1::int, * FROM unnest($2::text[], $3::int[], $4::bigint[], $5::text[], $6::text[])
         ON CONFLICT DO NOTHING RETURNING key
       ) DELETE FROM "AnkiTrash" t USING added WHERE t.key = added.key`,
      [
        deckId,
        files.map(({ name }) => name),
        files.map(({ size }) => size),
        files.map(({ modified }) => modified),
        files.map(({ key }) => key),
        files.map(({ type }) => type),
      ],
    );
  });
}

export type DeckFile =
  | { url: string }
  | { size: number; type: string; tag: string; read: (range: { start: number; end: number }) => Promise<Readable> };

/** The picture or the sound of a scene of ours, by the name that the site gives it, or null. */
export async function findOurs(db: Db, name: string): Promise<DeckFile | null> {
  const [, scene, kind] = OURS.exec(name) ?? [];
  if (!scene) return null;
  const [segment]: Array<{
    episode: number;
    storage: SegmentStorage;
    hashedId: string;
    storageBasePath: string;
    externalVideoId: string | null;
  }> = await db.query(
    `SELECT episode, storage, hashed_id AS "hashedId", storage_base_path AS "storageBasePath",
            external_video_id AS "externalVideoId"
       FROM "Segment" WHERE lower(public_id) = lower($1) AND status = 'ACTIVE'`,
    [scene],
  );
  if (!segment) return null;
  return { url: kind === 'mp3' ? getSegmentAudioUrl(segment) : getSegmentImageUrl(segment) };
}

/** A file by the name that a card gives it, or null. */
export async function findFile(db: Db, deckId: number, name: string): Promise<DeckFile | null> {
  const [file]: Array<{ size: number; type: string; key: string }> = await db.query(
    `SELECT size, type, key FROM "AnkiFile" WHERE deck_id = $1 AND name = $2`,
    [deckId, name],
  );
  if (file) {
    const { size, type, key } = file;
    return { size, type, tag: key.slice(key.indexOf('/') + 1), read: (range) => readFile(key, range) };
  }
  const [deck]: unknown[] = OURS.test(name) ? await db.query('SELECT 1 FROM "AnkiDeck" WHERE id = $1', [deckId]) : [];
  return deck ? findOurs(db, name) : null;
}

/** Files deleted in one go. */
const SWEEP = 500;

/** Deletes from the store the files that nobody has any more. */
export async function sweepTrash(db: Db): Promise<void> {
  for (;;) {
    const rows: Array<{ key: string }> = await db.query(
      `SELECT key FROM "AnkiTrash" WHERE after <= now() ORDER BY after, key LIMIT $1`,
      [SWEEP],
    );
    const gone: string[] = [];
    await eachOf(rows, AT_ONCE, async ({ key }) => {
      try {
        await removeFile(key);
        gone.push(key);
      } catch (error) {
        logger.warn({ err: error }, 'Could not delete a file of a reader');
      }
    });
    if (gone.length > 0) await db.query(`DELETE FROM "AnkiTrash" WHERE key = ANY($1::text[])`, [gone]);
    // The ones that failed wait for the next time.
    if (rows.length < SWEEP || gone.length < rows.length) return;
  }
}

/** The same, now and without making anybody wait. What it misses goes at night. */
export function sweepTrashSoon(db: Db): void {
  sweepTrash(db).catch((error: unknown) => logger.warn({ err: error }, 'Could not delete the files of a reader'));
}
