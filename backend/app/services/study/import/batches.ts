import type { DataSource } from 'typeorm';
import type {
  ImportedCard,
  ImportedSettings,
  ImportFound,
  ImportSource,
  ImportStart,
  ImportStatus,
  StudyImport,
} from '@brigadasos/nadeshiko-shared/studyImport';
import type { DeckSettings } from '@brigadasos/nadeshiko-shared/studyApi';
import { DuplicateKeyError, InvalidRequestError, NotFoundError } from '@app/errors';
import { changeStudy, type Db } from '../db';
import { addNotes, addNoteTypes, clearLooks, dropLostLooks, withoutNoteFiles } from '../own/looks';
import type { SettingsMove } from './settings';
import type { WordMove } from './vocabulary';

/**
 * The life of an import. Its cards arrive in pieces, a job looks at them, the reader says yes, another brings them in,
 * and all of it can be taken back. It is a `StudyBatch` of kind `import`, and its cards wait in `StudyImportRow` until
 * they are in: the ones left there are the work left.
 */

/** `StudyBatch.summary` of an import. */
export interface ImportSummary {
  source: ImportSource;
  cards: number;
  settings: ImportedSettings | null;
  /** The device's, for a reader without settings yet. */
  timeZone: string | null;
  /** Where the cards go that do not say a deck. Without it, in one with the name of the other app. Or the name that a deck
   * of their Anki has there, when it stays only here. */
  deck?: string;
  /** How far the check is, from 0 to 1, and what it found. */
  progress?: number;
  found?: ImportFound;
  /** What the reader wants besides the cards. */
  withSettings?: boolean;
  withMedia?: boolean;
  /** When a deck of their Anki stays only here (`keep.ts`): which one, the deck here that has its cards, and whether they
   * wait already. */
  leaves?: number;
  into?: number;
  filled?: boolean;
}

/** A deck of their Anki that an import took the place of, in this deck here, with what that one decides since. */
export interface LeftDeck {
  id: number;
  name: string;
  into: number;
  settings: DeckSettings;
}

/** What an import filled in on a card that was here: marks of the meaning and the note, and when one that it brought back
 * had been deleted, with the deck it was in and the texts that went from it. */
export type FilledCard = [
  id: string,
  meaning: string | null,
  note: string | null,
  removedAt: string | null,
  deck?: number | null,
  meaningBefore?: string | null,
  noteBefore?: string | null,
];

/** A manual vocabulary mark cleared when an active card for the same word was imported. */
export type MarkMove = [wordId: number, state: number, updatedAt: string];

/** `StudyBatch.before` of an import, from the moment it begins to bring cards in: what taking it back needs. */
export interface ImportBefore {
  settings?: SettingsMove;
  cards?: FilledCard[];
  words?: WordMove[];
  marks?: MarkMove[];
  /** The decks it made. */
  decks?: number[];
  left?: LeftDeck;
}

/** Bytes the cards of one import may take while they wait, and the ones that its notes may take, several times what the
 * largest collections need. */
const MAX_WAITING_BYTES = 300_000_000;

/**
 * Where an import is. A job that has written nothing for an hour died with its process, and an undo that never got to
 * its end has to be asked for again: both have failed.
 */
const STATUS = `CASE WHEN b.status IN ('checking', 'applying') AND b.updated_at < now() - interval '1 hour'
                       OR b.status = 'undone' AND b.undone_at IS NULL
                     THEN 'failed' ELSE b.status END`;
/** With a batch as `b`: it is an import that is bringing its cards in. */
export const IS_APPLYING = `b.kind = 'import' AND ${STATUS} = 'applying'`;
const WAITING = '(SELECT count(*)::int FROM "StudyImportRow" r WHERE r.batch_id = b.id)';
const COLUMNS = `b.id, ${STATUS} AS status, b.summary, b.error, b.created_at, ${WAITING} AS waiting`;

interface ImportRow {
  id: string;
  status: ImportStatus;
  summary: ImportSummary;
  error: string | null;
  created_at: Date;
  waiting: number;
}

function viewOf({ id, status, summary, error, created_at, waiting }: ImportRow): StudyImport {
  const { source, cards, settings, progress = 0, found = null, withMedia = true, deck = null, leaves } = summary;
  return {
    id,
    source,
    kept: leaves === undefined ? null : deck,
    status,
    createdAt: created_at.getTime(),
    cards,
    received: found ? cards : waiting,
    progress: found ? 1 - waiting / Math.max(1, cards) : progress,
    found: found && !withMedia ? { ...found, pictures: 0, sounds: 0, bytes: 0 } : found,
    settings,
    error,
  };
}

/** The reader's last imports, for them to go on with one or to take it back, which is over a month after it came: what it
 * took the place of goes then (`cleanLooks`). The ones that they gave up or took back left nothing here. */
export async function listImports(db: Db, userId: number): Promise<StudyImport[]> {
  const rows: ImportRow[] = await db.query(
    `SELECT ${COLUMNS} FROM "StudyBatch" b
      WHERE b.user_id = $1 AND b.kind = 'import' AND b.status <> 'cancelled' AND b.undone_at IS NULL
        AND (b.status <> 'done' OR b.updated_at > now() - interval '30 days')
      ORDER BY b.created_at DESC, b.id DESC LIMIT 10`,
    [userId],
  );
  return rows.map(viewOf);
}

export async function findImport(db: Db, userId: number, id: number): Promise<StudyImport> {
  const [row]: ImportRow[] = await db.query(
    `SELECT ${COLUMNS} FROM "StudyBatch" b WHERE b.id = $2 AND b.user_id = $1 AND b.kind = 'import'`,
    [userId, id],
  );
  if (!row) throw new NotFoundError('Import not found');
  return viewOf(row);
}

/** Writes to an import that is where `where` says, and tells whether it was. */
async function changeImport(db: Db, userId: number, id: number, set: string, where: string): Promise<boolean> {
  const rows: unknown[] = await db.query(
    `WITH u AS (
       UPDATE "StudyBatch" b SET updated_at = now(), ${set}
        WHERE b.id = $2 AND b.user_id = $1 AND b.kind = 'import' AND ${where}
       RETURNING 1
     ) SELECT 1 FROM u`,
    [userId, id],
  );
  return rows.length > 0;
}

/** Imports that have brought nothing in. */
const UNTOUCHED = `b.before IS NULL AND b.status IN ('receiving', 'checking', 'ready', 'failed')`;

/** A reader has one at a time, so this gives up the one they had left half way. */
export async function makeRoom(db: Db, userId: number): Promise<void> {
  const applying: unknown[] = await db.query(`SELECT 1 FROM "StudyBatch" b WHERE b.user_id = $1 AND ${IS_APPLYING}`, [
    userId,
  ]);
  if (applying.length > 0) throw new DuplicateKeyError('Another import is still bringing its cards in');
  await db.query(
    `WITH u AS (
       UPDATE "StudyBatch" b SET status = 'cancelled', updated_at = now()
        WHERE b.user_id = $1 AND b.kind = 'import' AND ${UNTOUCHED} RETURNING id
     ) DELETE FROM "StudyImportRow" WHERE batch_id IN (SELECT id FROM u)`,
    [userId],
  );
  await clearLooks(db, userId);
}

/** Starts an import, which waits for its cards. With `before` it begins to bring them in at once. */
export async function insertImport(
  db: Db,
  userId: number,
  summary: ImportSummary,
  before: ImportBefore | null = null,
): Promise<StudyImport> {
  const [batch]: Array<{ id: number }> = await db.query(
    `INSERT INTO "StudyBatch" (user_id, kind, status, summary, before) VALUES ($1, 'import', $2, $3::jsonb, $4::jsonb)
     RETURNING id`,
    [userId, before ? 'applying' : 'receiving', JSON.stringify(summary), before && JSON.stringify(before)],
  );
  return findImport(db, userId, batch?.id ?? 0);
}

export async function startImport(dataSource: DataSource, userId: number, start: ImportStart): Promise<StudyImport> {
  const { source, cards, settings = null, timeZone = null, deck, types = [] } = start;
  return changeStudy(dataSource, userId, async (db) => {
    await makeRoom(db, userId);
    const begun = await insertImport(db, userId, { source, cards, settings, timeZone, deck });
    await addNoteTypes(db, userId, begun.id, types);
    return begun;
  });
}

/** Keeps a piece of the cards, from the one number `from` on. The same piece twice is kept once. */
export async function addImportCards(
  db: Db,
  userId: number,
  id: number,
  from: number,
  cards: readonly ImportedCard[],
): Promise<StudyImport> {
  const kept: unknown[] = await db.query(
    `WITH import AS (
       SELECT b.id FROM "StudyBatch" b
        WHERE b.id = $2 AND b.user_id = $1 AND b.kind = 'import' AND b.status = 'receiving'
          AND (b.summary->>'cards')::int >= $3::int + jsonb_array_length($4::jsonb)
          AND (SELECT COALESCE(sum(pg_column_size(data)), 0) FROM "StudyImportRow" WHERE batch_id = $2) < $5
          AND (SELECT COALESCE(sum(pg_column_size(data)), 0) FROM "StudyOwnNote" WHERE batch_id = $2) < $5
        FOR SHARE
     ), kept AS (
       INSERT INTO "StudyImportRow" (batch_id, n, data)
       SELECT import.id, $3::int + v.n - 1, v.data
         FROM import, jsonb_array_elements($4::jsonb) WITH ORDINALITY AS v(data, n)
       ON CONFLICT (batch_id, n) DO UPDATE SET data = EXCLUDED.data
     ) SELECT 1 FROM import`,
    [userId, id, from, JSON.stringify(cards.map(withoutText)), MAX_WAITING_BYTES],
  );
  const now = await findImport(db, userId, id);
  if (kept.length === 0) throw new InvalidRequestError('This import takes no more cards');
  await addNotes(db, userId, id, cards);
  return now;
}

/** What its note says is kept apart, and goes on being there once the card is in. */
const withoutText = ({ look, ...card }: ImportedCard): ImportedCard =>
  look ? { ...card, look: { ...look, text: undefined } } : card;

/** Whether a job has to look at the cards now. */
export async function beginCheck(db: Db, userId: number, id: number): Promise<boolean> {
  const set = `status = 'checking', error = NULL, summary = b.summary || '{"progress": 0}'`;
  const where = `b.before IS NULL AND ${STATUS} IN ('receiving', 'failed') AND ${WAITING} = (b.summary->>'cards')::int`;
  if (await changeImport(db, userId, id, set, where)) {
    await dropLostLooks(db, id);
    return true;
  }
  const { status } = await findImport(db, userId, id);
  if (status === 'checking' || status === 'ready') return false;
  throw new InvalidRequestError(status === 'receiving' ? 'Some cards are still missing' : 'Start the import again');
}

/** Whether a job has to bring the cards in now: the first time, or to go on with the ones left. */
export async function beginApply(
  db: Db,
  userId: number,
  id: number,
  { settings, media }: { settings: boolean; media: boolean },
): Promise<boolean> {
  const first = `status = 'applying', error = NULL, before = '{}',
    summary = b.summary || '{"withSettings": ${settings}, "withMedia": ${media}}'`;
  if (await changeImport(db, userId, id, first, `b.status = 'ready'`)) {
    if (!media) await withoutNoteFiles(db, id);
    return true;
  }
  const again = `b.before IS NOT NULL AND b.status <> 'undone' AND ${STATUS} = 'failed'
    AND (${WAITING} > 0 OR b.summary ? 'leaves')`;
  // A deck of their Anki has gone on meanwhile: its cards are looked at again.
  const set = `status = 'applying', error = NULL, summary = b.summary - 'filled'`;
  if (await changeImport(db, userId, id, set, again)) return true;
  const { status } = await findImport(db, userId, id);
  if (status === 'applying' || status === 'done') return false;
  throw new InvalidRequestError('This import cannot be brought in now');
}

/** Gives up an import that has brought nothing in. */
export async function cancelImport(db: Db, userId: number, id: number): Promise<void> {
  if (await changeImport(db, userId, id, `status = 'cancelled'`, UNTOUCHED)) {
    await db.query(`DELETE FROM "StudyImportRow" WHERE batch_id = $1`, [id]);
    await clearLooks(db, userId);
  } else if ((await findImport(db, userId, id)).status !== 'cancelled') {
    throw new InvalidRequestError('Its cards are here already: undo it instead');
  }
}

/** An import, for the job that works on it. */
export interface ImportJob {
  id: string;
  user_id: number;
  created_at: Date;
  summary: ImportSummary;
  /** The settings are in. */
  settled: boolean;
}

/** The import while it is still in this step, noting that the job goes on. Null when the reader gave it up. */
export async function takeImport(
  db: Db,
  id: string,
  status: 'checking' | 'applying',
  summary: Partial<ImportSummary> = {},
): Promise<ImportJob | null> {
  const [job]: ImportJob[] = await db.query(
    `WITH u AS (
       UPDATE "StudyBatch" SET updated_at = now(), summary = summary || $3::jsonb
        WHERE id = $1 AND kind = 'import' AND status = $2
       RETURNING id, user_id, created_at, summary, before ? 'settings' AS settled
     ) SELECT * FROM u`,
    [id, status, JSON.stringify(summary)],
  );
  return job ?? null;
}

/** Says that a job gave up. What it had brought in stays, to go on from there or to take it back. */
export async function failImport(db: Db, id: string | number): Promise<void> {
  await db.query(
    `UPDATE "StudyBatch" SET status = 'failed', error = 'failed', updated_at = now()
      WHERE id = $1 AND kind = 'import' AND status IN ('checking', 'applying')`,
    [id],
  );
}

/** Clears away what was left half way a week ago. One that had begun to bring cards in can still be taken back. */
export async function clearAbandonedImports(db: Db): Promise<void> {
  await db.query(
    `DELETE FROM "StudyBatch" WHERE kind = 'import' AND before IS NULL AND updated_at < now() - interval '7 days'`,
  );
  await db.query(
    `DELETE FROM "StudyImportRow" r USING "StudyBatch" b
      WHERE b.id = r.batch_id AND b.updated_at < now() - interval '7 days'`,
  );
}
