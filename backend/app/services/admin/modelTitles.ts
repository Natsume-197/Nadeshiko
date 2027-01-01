import type { DataSource, EntityManager } from 'typeorm';
import type {
  ModelProblem,
  ModelProgress,
  ModelRun,
  ModelTitle,
  ModelTitles,
  ModelVersion,
  SaidWordVersion,
} from '@brigadasos/nadeshiko-shared/saidWords';
import { getMediaCoverUrl } from '@lib/utils/storage';
import type { Media } from '@app/models';
import { BY_HAND } from '@app/services/search/segmentDocument/saidWords';
import { isModelConnected } from './modelAnswers';

/** How far our model has got with each title (`WordModelTitle`). `modelReader.ts` reads the ones that are queued. */

type Db = Pick<DataSource | EntityManager, 'query'>;

/** The version in use: a title that another one read is one that this one has not read. */
export const MODEL_VERSION: SaidWordVersion = 'v1';

/** From here on what the model finds is put in place by itself. */
export const SURE = 0.997;

/** The PostgreSQL lock that whoever reads the titles holds. */
export const MODEL_LOCK = 18_260_523;

const IN_QUEUE = `'queued', 'reading', 'indexing'`;

/** Of a title `m` and what is known of its reading, `t`: it is new, it has new sentences, or another version read it. */
const IS_UNREAD = `(t.media_id IS NULL OR t.version IS DISTINCT FROM '${MODEL_VERSION}' OR t.sentences < m.num_segments)`;

const HAS_WORDS = `EXISTS (
  SELECT FROM "Segment" s WHERE s.media_id = m.id AND s.status = 'ACTIVE' AND s.tokens IS NOT NULL)`;
/** It is being read, could not be read, or was read just now. */
const MOVES = `(t.status IN ('reading', 'indexing', 'failed') OR t.done > 0 OR t.read_at > now() - interval '1 minute')`;

/** Keeps with a title how many changes it has, as many as the rows of its page. The list tells it of every title: to count them all
 * there took longer than the site waits for an answer. */
export async function countChanges(db: Db, mediaId: number): Promise<void> {
  // The row is left alone when the number is the same: a reading that is going on cannot be kept if somebody else writes in it.
  await db.query(
    `UPDATE "WordModelTitle" t SET changes = c.n
       FROM (SELECT count(DISTINCT (w.surface, w.before_id, w.word_id, w.is_name, w.source = $2))::int AS n
               FROM "SegmentSaidWord" w JOIN "Segment" s ON s.id = w.segment_id
              WHERE s.media_id = $1 AND s.status = 'ACTIVE') c
      WHERE t.media_id = $1 AND t.changes <> c.n`,
    [mediaId, BY_HAND],
  );
}

/** The titles that have sentences to read. With `isMoving`, only the ones that are being read, or were just now. */
async function listTitles(db: Db, isMoving = false): Promise<ModelTitle[]> {
  const rows: Array<Omit<ModelTitle, 'coverUrl'> & Pick<Media, 'storage' | 'storageBasePath'>> = await db.query(
    `SELECT m.public_id AS "publicId", coalesce(nullif(m.english_name, ''), m.romaji_name) AS title,
            m.japanese_name AS japanese, m.storage, m.storage_base_path AS "storageBasePath", m.num_segments AS sentences,
            CASE WHEN t.status IN ('reading', 'indexing') OR t.done > 0 AND t.status = 'queued' THEN 'reading'
                 WHEN t.status = 'queued' THEN 'waiting'
                 WHEN t.status = 'failed' THEN 'failed'
                 WHEN t.status = 'unread' OR ${IS_UNREAD} THEN 'unread'
                 ELSE 'read' END AS state,
            CASE WHEN t.status = 'indexing' THEN 1 WHEN t.total > 0 THEN t.done::real / t.total ELSE 0 END AS progress,
            coalesce(t.changes, 0) AS changes
       FROM "Media" m LEFT JOIN "WordModelTitle" t ON t.media_id = m.id
      WHERE ${isMoving ? MOVES : HAS_WORDS} ORDER BY title, "publicId"`,
  );
  return rows.map(({ storage, storageBasePath, ...title }) => ({
    ...title,
    coverUrl: getMediaCoverUrl({ storage, storageBasePath }),
  }));
}

/** The last thing that an admin decided in each place. */
const DECIDED = `
  SELECT DISTINCT ON (segment_id, start) * FROM "SegmentWordDecision"
   WHERE segment_id IS NOT NULL ORDER BY segment_id, start, id DESC`;

/** What each version has said in the titles that it read, and how much of it agrees with what an admin decided. */
async function listVersions(db: Db): Promise<ModelVersion[]> {
  return db.query(
    `WITH read AS (
       SELECT version, count(*)::int AS titles, sum(changes)::int AS changes, sum(doubts)::int AS doubts
         FROM "WordModelReading" GROUP BY 1),
          judged AS (
       SELECT r.version, count(*)::int AS judged,
              count(*) FILTER (WHERE d.is_name = coalesce(a.is_name, false)
                                 AND d.word_id IS NOT DISTINCT FROM CASE WHEN a.version IS NULL THEN d.before_id ELSE a.word_id END)::int AS "right"
         FROM (${DECIDED}) d
         JOIN "WordModelReading" r ON r.media_id = d.media_id
              AND (d.taught IS NULL OR substr(r.version, 2)::int < substr(d.taught, 2)::int)
         LEFT JOIN "SegmentWordAnswer" a ON a.segment_id = d.segment_id AND a.start = d.start AND a.version = r.version
        GROUP BY 1)
     SELECT version, version = $1 AS "isInUse", titles, changes, doubts, coalesce(judged, 0) AS judged, coalesce("right", 0) AS "right"
       FROM read LEFT JOIN judged USING (version)
      ORDER BY substr(version, 2)::int DESC`,
    [MODEL_VERSION],
  );
}

/** What keeps the model from reading, if anything does. */
async function problemOf(db: Db): Promise<ModelProblem | null> {
  if (!isModelConnected()) return 'unconnected';
  const [found]: Array<{ problem: ModelProblem }> = await db.query(
    'SELECT problem FROM "WordModelTitle" WHERE problem IS NOT NULL LIMIT 1',
  );
  return found?.problem ?? null;
}

/** How far the queue has got since it was last empty. */
async function runOf(db: Db): Promise<ModelRun | null> {
  const [run]: ModelRun[] = await db.query(
    `SELECT count(*)::int AS titles, (count(*) FILTER (WHERE NOT is_left))::int AS done,
            sum(sentences)::int AS sentences, coalesce(sum(sentences * (1 - read)) FILTER (WHERE is_left), 0)::int AS "left"
       FROM (SELECT m.num_segments AS sentences, t.status IN (${IN_QUEUE}) AS is_left,
                    CASE WHEN t.status = 'indexing' THEN 1 WHEN t.total > 0 THEN t.done::real / t.total ELSE 0 END AS read
               FROM "WordModelTitle" t JOIN "Media" m ON m.id = t.media_id WHERE t.queued_at IS NOT NULL) q
     HAVING bool_or(is_left)`,
  );
  return run ?? null;
}

export async function modelTitles(db: Db): Promise<ModelTitles> {
  const [progress, versions, [{ decided }]] = await Promise.all([
    modelProgress(db, { all: true }),
    listVersions(db),
    db.query(`SELECT count(*)::int AS decided FROM (${DECIDED}) d`),
  ]);
  return { ...progress, versions, decided };
}

/** How the reading goes, light enough to ask for every few seconds. */
export async function modelProgress(db: Db, { all = false } = {}): Promise<ModelProgress> {
  const [titles, problem, run] = await Promise.all([listTitles(db, !all), problemOf(db), runOf(db)]);
  return { titles, problem, run };
}

/** Before something is put in the queue: when it is empty, the run that it is part of starts now. */
export async function startRun(db: Db): Promise<void> {
  await db.query(
    `UPDATE "WordModelTitle" SET queued_at = NULL
      WHERE queued_at IS NOT NULL AND NOT EXISTS (SELECT FROM "WordModelTitle" WHERE status IN (${IN_QUEUE}))`,
  );
}

/** Puts some titles in the queue, in the order given. One that was read is read again. */
export async function runTitles(db: Pick<DataSource, 'transaction'>, publicIds: readonly string[]): Promise<void> {
  await db.transaction(async (tx) => {
    await startRun(tx);
    // Without it the model is asked again, instead of taking what it said before.
    await tx.query(
      `UPDATE "WordModelReading" r SET digest = NULL FROM "WordModelTitle" t JOIN "Media" m ON m.id = t.media_id
        WHERE r.media_id = t.media_id AND r.version = $2 AND m.public_id = ANY($1::text[]) AND t.status = 'read' AND NOT ${IS_UNREAD}`,
      [publicIds, MODEL_VERSION],
    );
    await tx.query(
      `INSERT INTO "WordModelTitle" AS t (media_id, status, queued_at)
       SELECT m.id, 'queued', now() + asked.n * interval '1 microsecond'
         FROM unnest($1::text[]) WITH ORDINALITY AS asked(id, n) JOIN "Media" m ON m.public_id = asked.id
       ON CONFLICT (media_id) DO UPDATE SET status = 'queued', queued_at = EXCLUDED.queued_at, problem = NULL, total = 0, done = 0
        WHERE t.status NOT IN (${IN_QUEUE})`,
      [publicIds],
    );
    await tx.query('UPDATE "WordModelTitle" SET problem = NULL WHERE problem IS NOT NULL');
  });
}

/** Empties the queue, and with a problem says why. What was already read stays, and nothing of a title that was half read. */
export async function stopTitles(db: Db, problem: ModelProblem | null = null): Promise<void> {
  await db.query(
    `UPDATE "WordModelTitle" t
        SET status = CASE WHEN ${IS_UNREAD} THEN 'unread' ELSE 'read' END, ticket = NULL, problem = $1, total = 0, done = 0
       FROM "Media" m WHERE m.id = t.media_id AND t.status IN ('queued', 'reading')`,
    [problem],
  );
}

/** What an admin decided, as lessons for `version`: these no longer say how good it is, nor any later one. */
export async function takeLessons(db: Db, version: SaidWordVersion): Promise<object[]> {
  const rows: Array<{ id: number; sentence: string; b: number; s: string }> = await db.query(
    `SELECT id, segment_id AS sid, media_id AS m, start AS b, surface AS s, sentence, coalesce(translation, '') AS en,
            before_id AS "before", word_id AS a, is_name AS "isName", 'hand' AS "by"
       FROM (${DECIDED}) d ORDER BY id`,
  );
  await db.query('UPDATE "SegmentWordDecision" SET taught = $1 WHERE taught IS NULL AND id = ANY($2::int[])', [
    version,
    rows.map(({ id }) => id),
  ]);
  return rows.map(({ id: _, sentence, ...row }) => ({
    ...row,
    ja: `${sentence.slice(0, row.b)}【${row.s}】${sentence.slice(row.b + row.s.length)}`,
  }));
}
