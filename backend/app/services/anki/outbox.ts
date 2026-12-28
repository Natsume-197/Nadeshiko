import type { AnkiLinks, AnkiNote, AnkiNoteError } from '@brigadasos/nadeshiko-shared/ankiAddon';
import { MAX_WAITING_NOTES } from '@brigadasos/nadeshiko-shared/ankiAddon';
import { DuplicateKeyError } from '@app/errors';
import type { Db } from '@app/services/study/db';
import { isOnHold } from './hold';

/** Notes made on the site for an Anki that was not open. The add-on collects them the next time it is. */

/** Notes, and bytes of them, in one delivery. The add-on asks again until there are none. */
const DELIVERY_NOTES = 20;
const DELIVERY_BYTES = 8_000_000;
/** Room for the notes of one reader: a hundred with a sound of their own, or as many as may wait without one. */
const MAX_WAITING_BYTES = 60_000_000;
const MAX_FAILED = 100;

/** Puts a note on its way. Doing it again, after an answer that got lost, changes nothing. */
export async function sendNote(db: Db, userId: number, id: string, note: AnkiNote): Promise<void> {
  const added: unknown[] = await db.query(
    `WITH added AS (
       INSERT INTO "AnkiOutbox" (id, user_id, note, word)
       SELECT $2, $1, $3::jsonb, $4
         FROM "AnkiOutbox" WHERE user_id = $1 AND done_at IS NULL
       HAVING count(*) < $5 AND COALESCE(sum(pg_column_size(note)), 0) < $6
       ON CONFLICT (id) DO NOTHING RETURNING 1
     ) SELECT 1 FROM added`,
    [userId, id, JSON.stringify(note), note.word ?? null, MAX_WAITING_NOTES, MAX_WAITING_BYTES],
  );
  if (added.length > 0) return;
  const [there]: Array<{ mine: boolean }> = await db.query(
    `SELECT user_id = $1 AS mine FROM "AnkiOutbox" WHERE id = $2`,
    [userId, id],
  );
  if (!there) throw new DuplicateKeyError('Too many notes are already waiting for Anki');
  if (!there.mine) throw new DuplicateKeyError('Another note has this id');
}

export async function countWaiting(db: Db, userId: number): Promise<number> {
  const [row]: Array<{ waiting: number }> = await db.query(
    `SELECT count(*)::int AS waiting FROM "AnkiOutbox" WHERE user_id = $1 AND done_at IS NULL`,
    [userId],
  );
  return row?.waiting ?? 0;
}

/** The notes that are not in Anki: those on their way, and those it did not take. */
export async function notesNotThere(db: Db, userId: number): Promise<AnkiLinks['notes']> {
  const rows: Array<{ id: string; word: string | null; error: AnkiNoteError | null; at: Date }> = await db.query(
    `SELECT id, word, error, COALESCE(done_at, created_at) AS at FROM "AnkiOutbox"
      WHERE user_id = $1 AND (done_at IS NULL OR error IS NOT NULL)
      ORDER BY done_at IS NOT NULL, COALESCE(done_at, created_at) DESC, id LIMIT $2`,
    [userId, MAX_WAITING_NOTES + MAX_FAILED],
  );
  return rows.map(({ at, ...note }) => ({ ...note, at: at.getTime() }));
}

/** Everything there is of the reader's notes, for the export of their account. */
export async function allNotes(db: Db, userId: number): Promise<Array<Record<string, unknown>>> {
  return db.query(
    `SELECT id, word, note, error, created_at AS "createdAt", claimed_at AS "takenAt", done_at AS "doneAt"
       FROM "AnkiOutbox" WHERE user_id = $1 ORDER BY created_at, id`,
    [userId],
  );
}

/** Takes back a note that is not known to be in Anki: one that an Anki took and never spoke of again too. */
export async function removeNote(db: Db, userId: number, id: string): Promise<boolean> {
  const removed: unknown[] = await db.query(
    `WITH removed AS (
       DELETE FROM "AnkiOutbox" WHERE id = $2 AND user_id = $1 AND (done_at IS NULL OR error IS NOT NULL) RETURNING 1
     ) SELECT 1 FROM removed`,
    [userId, id],
  );
  return removed.length > 0;
}

/**
 * The next notes for this Anki, which has ten minutes to confirm them or gets them again. Another Anki waits a day: until
 * the first one syncs, it can't see that the note is there, and would make a second one.
 */
export async function claimNotes(
  db: Db,
  userId: number,
  linkId: string,
): Promise<Array<{ id: string; note: AnkiNote }>> {
  if (await isOnHold(db)) return [];
  return db.query(
    `WITH free AS (
       SELECT id, note, created_at FROM "AnkiOutbox"
        WHERE user_id = $1 AND done_at IS NULL
          AND (claimed_at IS NULL OR claimed_at < now() - interval '1 day'
               OR claimed_by = $2 AND claimed_at < now() - interval '10 minutes')
        ORDER BY created_at, id LIMIT $3 FOR UPDATE SKIP LOCKED
     ), sized AS (
       SELECT id, row_number() OVER turn AS n, sum(octet_length(note::text)) OVER turn AS bytes
         FROM free WINDOW turn AS (ORDER BY created_at, id)
     ), taken AS (
       UPDATE "AnkiOutbox" o SET claimed_by = $2, claimed_at = now()
         FROM sized WHERE o.id = sized.id AND (sized.n = 1 OR sized.bytes <= $4)
       RETURNING o.id, o.note, sized.n
     ) SELECT id, note FROM taken ORDER BY n`,
    [userId, linkId, DELIVERY_NOTES, DELIVERY_BYTES],
  );
}

export interface NoteResult {
  id: string;
  /** Its number in Anki, or that of the one it repeats. */
  noteId: number | null;
  error: AnkiNoteError | null;
}

/** What became of the notes taken. Their content is no longer needed. */
export async function finishNotes(
  db: Db,
  userId: number,
  linkId: string,
  results: readonly NoteResult[],
): Promise<void> {
  await db.query(
    `WITH done AS (
       UPDATE "AnkiOutbox" o SET done_at = now(), note = NULL, note_id = r.note_id, error = r.error
         FROM unnest($3::uuid[], $4::bigint[], $5::text[]) AS r(id, note_id, error)
        WHERE o.id = r.id AND o.user_id = $1 AND o.claimed_at IS NOT NULL AND o.done_at IS NULL
       RETURNING o.error
     ) UPDATE "AnkiLink" SET notes_at = now() WHERE id = $2 AND EXISTS (SELECT 1 FROM done WHERE error IS NULL)`,
    [
      userId,
      linkId,
      results.map((result) => result.id),
      results.map((result) => result.noteId),
      results.map((result) => result.error),
    ],
  );
}
