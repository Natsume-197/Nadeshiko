import { randomUUID } from 'node:crypto';
import type { DataSource } from 'typeorm';
import {
  LOOK_FILE,
  MAX_OWN_FILES_BYTES,
  type MissingFile,
  OWN_FILES,
  type OwnFilesHere,
  type SentFiles,
} from '@brigadasos/nadeshiko-shared/studyImport';
import { smallSound } from '@brigadasos/nadeshiko-shared/smallSound';
import { type DeckFile, storeFiles } from '@app/services/anki/deck/files';
import { extensionOf, typeOfFile, typeOfOwn } from '@app/services/anki/deck/fileType';
import { readFile } from '@app/services/anki/deck/store';
import type { Db } from '../db';
import { COMES_FROM_ANKI } from './fromAnki';
import { BYTES_HERE, cleanLooks, deleteLookFiles, isNeeded, missingLookFiles, SAME_IN_LOOK } from './looks';
import { OWN_FOLDER } from './scenes';

/** The pictures and sounds of the readers' own cards, and all that the look of some of them needs. Their rows come with the
 * import, and the files after it. */

/** With a file as `f`: only the reader can bring it, from the file that it was in, and the look of its card does not. */
const IS_MISSING = `f.key IS NULL AND NOT ${COMES_FROM_ANKI} AND NOT EXISTS (
  SELECT 1 FROM "StudyLookFile" l WHERE ${SAME_IN_LOOK} AND (l.key IS NOT NULL OR ${isNeeded('l')}))`;

/** Those of the cards that come up first, first. */
export async function missingFiles(db: Db, userId: number): Promise<MissingFile[]> {
  const rows: Array<{ card: number; file: number; name: string; size: number }> = await db.query(
    `SELECT f.card_id::float8 AS card, f.file, f.name, f.size
       FROM "StudyOwnFile" f JOIN "StudyCard" c ON c.id = f.card_id
      WHERE f.user_id = $1 AND ${IS_MISSING} AND c.removed_at IS NULL
      ORDER BY c.suspended_at IS NOT NULL, c.state = 0, c.due_at, c.id, f.file`,
    [userId],
  );
  const own = rows.map(({ card, file, name, size }): MissingFile => [card, file, name, size]);
  return [...own, ...(await missingLookFiles(db, userId))];
}

export async function filesHere(db: Db, userId: number): Promise<OwnFilesHere> {
  const [here]: [Omit<OwnFilesHere, 'limit'>] = await db.query(
    `SELECT sum(files)::int AS files, ${BYTES_HERE}::float8 AS bytes, sum(missing)::int AS missing FROM (
       SELECT count(f.key) AS files, count(*) FILTER (WHERE ${IS_MISSING} AND c.removed_at IS NULL) AS missing
         FROM "StudyOwnFile" f JOIN "StudyCard" c ON c.id = f.card_id WHERE f.user_id = $1
       UNION ALL
       SELECT count(f.key), count(*) FILTER (WHERE f.key IS NULL AND ${isNeeded('f')})
         FROM "StudyLookFile" f WHERE f.user_id = $1) counts`,
    [userId],
  );
  return { ...here, limit: MAX_OWN_FILES_BYTES };
}

/** Only what they take, which is asked with every few that come: `filesHere` also counts what is missing, and is slow. */
async function bytesHere(db: Db, userId: number): Promise<number> {
  const [{ bytes }]: [{ bytes: number }] = await db.query(`SELECT ${BYTES_HERE}::float8 AS bytes`, [userId]);
  return bytes;
}

/**
 * Keeps files that cards of this reader were waiting for, `bytes` being one after another. One that is no picture or
 * sound, or has nothing in it, is not waited for any more. `full` says that some did not fit.
 */
export async function saveOwnFiles(
  dataSource: DataSource,
  userId: number,
  sent: SentFiles['files'],
  bytes: Buffer,
): Promise<{ saved: number; full: boolean }> {
  const waiting: Array<{ card: number; file: number; name: string }> = await dataSource.query(
    `WITH v AS (SELECT * FROM unnest($2::bigint[], $3::smallint[]) AS v(card, file))
     SELECT f.card_id::float8 AS card, f.file, f.name FROM "StudyOwnFile" f
       JOIN v ON v.card = f.card_id AND v.file = f.file WHERE f.user_id = $1 AND f.key IS NULL
     UNION ALL
     SELECT f.id::float8, v.file, f.name FROM "StudyLookFile" f
       JOIN v ON v.card = f.id AND v.file = ${LOOK_FILE} WHERE f.user_id = $1 AND f.key IS NULL`,
    [userId, sent.map(([card]) => card), sent.map(([, file]) => file)],
  );
  const names = new Map(waiting.map(({ card, file, name }) => [`${card}:${file}`, name]));
  let room = MAX_OWN_FILES_BYTES - (await bytesHere(dataSource, userId));
  let full = false;
  let from = 0;
  const useless: Array<[card: number, file: number]> = [];
  const files = sent.flatMap(([card, file, size]) => {
    const whole = bytes.subarray(from, from + size);
    from += size;
    const name = names.get(`${card}:${file}`);
    if (name === undefined) return [];
    const kind = OWN_FILES[file] === 'picture' ? 'picture' : 'sound';
    // A template can need anything, and nothing of it is a page: see `fileType.ts`.
    const isOfLook = file === LOOK_FILE && whole.length > 0;
    const type = isOfLook ? typeOfFile(name, whole) : typeOfOwn(kind, name, whole);
    if (!type) {
      useless.push([card, file]);
      return [];
    }
    // A browser has done it already, and an add-on does not know how.
    const content = type === 'audio/wav' ? Buffer.from(smallSound(new Uint8Array(whole))) : whole;
    if (content.length > room) {
      full = true;
      return [];
    }
    room -= content.length;
    return [{ card, file, content, type, key: `${OWN_FOLDER}${randomUUID()}.${extensionOf(type)}` }];
  });
  if (useless.length > 0) {
    await dataSource.query(
      `WITH v AS (SELECT * FROM unnest($2::bigint[], $3::smallint[]) AS v(card, file)), looks AS (
         DELETE FROM "StudyLookFile" f USING v
          WHERE f.user_id = $1 AND f.key IS NULL AND f.id = v.card AND v.file = ${LOOK_FILE}
       ) DELETE FROM "StudyOwnFile" f USING v
        WHERE f.user_id = $1 AND f.key IS NULL AND f.card_id = v.card AND f.file = v.file`,
      [userId, useless.map(([card]) => card), useless.map(([, file]) => file)],
    );
  }
  if (files.length === 0) return { saved: 0, full };
  await storeFiles(dataSource, files);
  // One whose card has gone meanwhile stays in the trash.
  const kept: unknown[] = await dataSource.query(
    `WITH v AS (
       SELECT * FROM unnest($2::bigint[], $3::smallint[], $4::int[], $5::text[], $6::text[]) AS v(card, file, bytes, type, key)
     ), own AS (
       UPDATE "StudyOwnFile" f SET bytes = v.bytes, type = v.type, key = v.key FROM v
        WHERE f.user_id = $1 AND f.key IS NULL AND f.card_id = v.card AND f.file = v.file
       RETURNING f.key
     ), looks AS (
       UPDATE "StudyLookFile" f SET bytes = v.bytes, type = v.type, key = v.key FROM v
        WHERE f.user_id = $1 AND f.key IS NULL AND f.id = v.card AND v.file = ${LOOK_FILE}
       RETURNING f.key
     ), kept AS (SELECT key FROM own UNION ALL SELECT key FROM looks),
     untrashed AS (DELETE FROM "AnkiTrash" t USING kept WHERE t.key = kept.key)
     SELECT key FROM kept`,
    [
      userId,
      files.map(({ card }) => card),
      files.map(({ file }) => file),
      files.map(({ content }) => content.length),
      files.map(({ type }) => type),
      files.map(({ key }) => key),
    ],
  );
  return { saved: kept.length, full };
}

/** One of a reader's files by the name it has here, or null. */
export async function findOwnFile(db: Db, userId: number, name: string): Promise<DeckFile | null> {
  const key = `${OWN_FOLDER}${name}`;
  const [file]: Array<{ size: number; type: string }> = await db.query(
    `SELECT bytes AS size, type FROM "StudyOwnFile" WHERE key = $2 AND user_id = $1
     UNION ALL SELECT bytes, type FROM "StudyLookFile" WHERE key = $2 AND user_id = $1`,
    [userId, key],
  );
  return file ? { ...file, tag: name, read: (range) => readFile(key, range) } : null;
}

/** Stops waiting for the files that never came. */
export async function forgetMissing(db: Db, userId: number): Promise<void> {
  await db.query(`DELETE FROM "StudyOwnFile" f WHERE f.user_id = $1 AND ${IS_MISSING}`, [userId]);
  await db.query(`DELETE FROM "StudyLookFile" f WHERE f.user_id = $1 AND f.key IS NULL AND ${isNeeded('f')}`, [userId]);
}

/** Deletes what all the reader's cards had of their own: they show our scenes from now on. */
export async function deleteOwn(db: Db, userId: number): Promise<void> {
  await db.query('DELETE FROM "AnkiKeptCard" WHERE user_id = $1', [userId]);
  // First on their own, all at once, and not one by one with each scene.
  await db.query('DELETE FROM "StudyOwnFile" WHERE user_id = $1', [userId]);
  await db.query('DELETE FROM "StudyOwnScene" o USING "StudyCard" c WHERE c.id = o.card_id AND c.user_id = $1', [
    userId,
  ]);
  await deleteLookFiles(db, userId);
}

/** Every night: what the cards that the reader deleted a month ago had. */
export async function cleanOwn(db: Db): Promise<void> {
  await cleanLooks(db);
  await db.query(
    `DELETE FROM "StudyOwnScene" o USING "StudyCard" c
      WHERE c.id = o.card_id AND c.removed_at < now() - interval '30 days'`,
  );
}
