import { randomUUID } from 'node:crypto';
import { In, type DataSource, type EntityManager } from 'typeorm';
import type { ModelProblem } from '@brigadasos/nadeshiko-shared/saidWords';
import { Segment } from '@app/models';
import { type FoundSaidWord, replaceSaidWords } from '@app/services/search/segmentDocument/saidWords';
import { SegmentIndexer } from '@app/services/search/segmentDocument/SegmentIndexer';
import { client, INDEX_NAME } from '@config/elasticsearch';
import { describeWords, digest, type Prompt, prompts, type PromptWord } from './modelPrompts';
import { countChanges, MODEL_VERSION, startRun, SURE } from './modelTitles';

/** What our model finds in a title: asked in batches, kept, and then sent to search. */

/** From here to `SURE` it is a doubt for an admin. Below, it is more often wrong than right. */
const DOUBT = 0.9;

/** Few enough for the progress to be seen, and enough for the GPU not to wait between one and the next. */
const BATCH = 1_000;
/** The sentences of an episode come in one after the other: a title is read when none has for this long. */
const SETTLED_MINUTES = 10;
const ROWS_AT_ONCE = 5_000;
const INDEX_BATCH = 500;

/** One that the model gives, with how certain it is and the word that the spelling gave. */
export type ModelWord = FoundSaidWord & { beforeId: number; sure: number };

function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message);
}

const columns = (words: readonly ModelWord[]) => [
  words.map((word) => word.segmentId),
  words.map((word) => word.start),
  words.map((word) => word.surface),
];

/** They must be of tokens that the title has now, and of words that the dictionary has now. */
async function checkWords(tx: EntityManager, mediaId: number, words: readonly ModelWord[]): Promise<void> {
  check(
    words.every(({ sure, beforeId, wordId }) => sure >= 0 && sure <= 1 && beforeId > 0 && wordId !== beforeId),
    'A word has no certainty, or changes nothing',
  );
  check(new Set(words.map((word) => `${word.segmentId}:${word.start}`)).size === words.length, 'A place comes twice');
  for (let start = 0; start < words.length; start += ROWS_AT_ONCE) {
    const slice = words.slice(start, start + ROWS_AT_ONCE);
    const [{ n }] = await tx.query(
      `SELECT count(*)::int AS n FROM unnest($1::int[], $2::int[], $3::text[]) AS w(id, start, surface)
         JOIN "Segment" s ON s.id = w.id AND s.media_id = $4
        WHERE EXISTS (SELECT FROM jsonb_array_elements(s.tokens) k
                       WHERE (k->>'b')::int = w.start AND k->>'s' = w.surface)`,
      [...columns(slice), mediaId],
    );
    check(n === slice.length, `Title ${mediaId} is not cut in words as when it was read: read it again`);
  }
  const ids = [...new Set(words.flatMap(({ wordId }) => wordId ?? []))];
  const [{ n }] = await tx.query(
    `SELECT count(*)::int AS n FROM dict.word WHERE active AND source = 'jmdict' AND id = ANY($1::int[])`,
    [ids],
  );
  check(n === ids.length, 'The dictionary does not have some of the words');
}

/** Keeps what a version says in a title, in place of what the same version said before. Nothing in use changes. */
export async function keepAnswers(
  tx: EntityManager,
  mediaId: number,
  version: string,
  words: readonly ModelWord[],
): Promise<void> {
  await checkWords(tx, mediaId, words);
  await tx.query(
    `DELETE FROM "SegmentWordAnswer" a USING "Segment" s WHERE s.id = a.segment_id AND s.media_id = $1 AND a.version = $2`,
    [mediaId, version],
  );
  const answers = words.filter((word) => word.sure >= DOUBT);
  for (let start = 0; start < answers.length; start += ROWS_AT_ONCE) {
    const slice = answers.slice(start, start + ROWS_AT_ONCE);
    await tx.query(
      `INSERT INTO "SegmentWordAnswer" (segment_id, start, surface, before_id, word_id, is_name, sure, version)
       SELECT a.*, $8 FROM unnest($1::int[], $2::int[], $3::text[], $4::int[], $5::int[], $6::boolean[], $7::real[]) AS a`,
      [
        ...columns(slice),
        slice.map((word) => word.beforeId),
        slice.map((word) => word.wordId),
        slice.map((word) => word.isName ?? false),
        slice.map((word) => word.sure),
        version,
      ],
    );
  }
  // The same change in several sentences is one, as in the page of the title.
  await tx.query(
    `INSERT INTO "WordModelReading" (media_id, version, digest, changes, doubts)
     SELECT $1::int, $2::text, $3, count(*) FILTER (WHERE is_sure), count(*) FILTER (WHERE NOT is_sure)
       FROM (SELECT DISTINCT a.surface, a.before_id, a.word_id, a.is_name, a.sure >= $4::real AS is_sure
               FROM "SegmentWordAnswer" a JOIN "Segment" s ON s.id = a.segment_id
              WHERE s.media_id = $1::int AND a.version = $2::text AND s.status = 'ACTIVE') a
     ON CONFLICT (media_id, version) DO UPDATE
       SET digest = EXCLUDED.digest, changes = EXCLUDED.changes, doubts = EXCLUDED.doubts, read_at = now()`,
    [mediaId, version, await digest(tx, mediaId), SURE],
  );
}

/** What the version in use already said of a title whose sentences are still the same: it was read before it was in use. */
async function keptAnswers(tx: EntityManager, mediaId: number): Promise<ModelWord[] | null> {
  const [reading] = await tx.query('SELECT digest FROM "WordModelReading" WHERE media_id = $1 AND version = $2', [
    mediaId,
    MODEL_VERSION,
  ]);
  if (!reading?.digest || reading.digest !== (await digest(tx, mediaId))) return null;
  return tx.query(
    `SELECT a.segment_id AS "segmentId", a.start, a.surface, a.before_id AS "beforeId", a.word_id AS "wordId",
            a.is_name AS "isName", a.sure
       FROM "SegmentWordAnswer" a JOIN "Segment" s ON s.id = a.segment_id WHERE s.media_id = $1 AND a.version = $2`,
    [mediaId, MODEL_VERSION],
  );
}

/** Keeps what a version says in a title, puts in place what it is sure of, and leaves its sentences for `publishTitle`. What
 * an admin chose by hand stays. */
export async function saveReading(
  tx: EntityManager,
  mediaId: number,
  version: string,
  words: readonly ModelWord[],
): Promise<void> {
  await keepAnswers(tx, mediaId, version, words);
  const sure = words.filter((word) => word.sure >= SURE);
  const touched = await replaceSaidWords(tx, [mediaId], version, sure);
  await tx.query(
    `INSERT INTO "WordModelTitle" (media_id, status, version, sentences, to_index)
     SELECT id, 'indexing', $2, num_segments, $3::int[] FROM "Media" WHERE id = $1
     ON CONFLICT (media_id) DO UPDATE SET status = 'indexing', version = EXCLUDED.version, sentences = EXCLUDED.sentences,
       to_index = EXCLUDED.to_index, digest = NULL, ticket = NULL, problem = NULL, total = 0, done = 0`,
    [mediaId, version, touched],
  );
  await countChanges(tx, mediaId);
  await tx.query('DELETE FROM "WordModelBatch" WHERE media_id = $1', [mediaId]);
}

/** Sends to search the sentences that a reading changed. If it is interrupted it can be done again from the start. */
export async function publishTitle(db: Pick<DataSource, 'query'>, mediaId: number): Promise<void> {
  const [row]: Array<{ ids: number[] | null }> = await db.query(
    `SELECT to_index AS ids FROM "WordModelTitle" WHERE media_id = $1 AND status = 'indexing'`,
    [mediaId],
  );
  if (!row) return;
  const ids = row.ids ?? [];
  for (let start = 0; start < ids.length; start += INDEX_BATCH) {
    const segments = await Segment.find({ where: { id: In(ids.slice(start, start + INDEX_BATCH)) } });
    const { failed, succeeded } = await SegmentIndexer.bulkIndex(segments);
    check(!failed && succeeded === segments.length, `Title ${mediaId}: some sentences could not be sent to search`);
  }
  if (ids.length > 0) await client.indices.refresh({ index: INDEX_NAME });
  await db.query(
    `UPDATE "WordModelTitle" SET status = 'read', read_at = clock_timestamp(), to_index = NULL
      WHERE media_id = $1 AND status = 'indexing'`,
    [mediaId],
  );
}

/** The title whose sentences are still to be sent to search, if there is one. */
export async function titleToPublish(db: Pick<DataSource, 'query'>): Promise<number | null> {
  const [row] = await db.query(`SELECT media_id AS id FROM "WordModelTitle" WHERE status = 'indexing' LIMIT 1`);
  return row?.id ?? null;
}

/** Leaves the questions of a title ready. False when it has nothing to ask. */
async function prepareTitle(tx: EntityManager, mediaId: number): Promise<boolean> {
  await tx.query('DELETE FROM "WordModelBatch" WHERE media_id = $1', [mediaId]);
  const items = await prompts(tx, mediaId);
  for (let at = 0; at < items.length; at += BATCH) {
    await tx.query('INSERT INTO "WordModelBatch" (media_id, offset_n, prompts) VALUES ($1, $2, $3)', [
      mediaId,
      at,
      JSON.stringify(items.slice(at, at + BATCH)),
    ]);
  }
  await tx.query('UPDATE "WordModelTitle" SET total = $2, digest = $3 WHERE media_id = $1', [
    mediaId,
    items.length,
    await digest(tx, mediaId),
  ]);
  return items.length > 0;
}

export type ClaimedBatch =
  | { ticket: string; items: Prompt[]; dictionary: PromptWord[] }
  /** There was nothing to ask of that title, or it could not be prepared. */
  | { mediaId: number; error?: unknown };

/** Puts in the queue the titles that came in after the model did, and the ones that it read and have new sentences, once those
 * are in. The ones from before wait for an admin to ask for them. */
export async function queueNewTitles(db: Pick<DataSource, 'query'>): Promise<void> {
  await startRun(db);
  // The sentences are only looked at for the few titles that may be new: this is asked all the time.
  await db.query(
    `WITH found AS MATERIALIZED (
       SELECT m.id FROM "Media" m LEFT JOIN "WordModelTitle" t ON t.media_id = m.id
        WHERE t.media_id IS NULL OR t.status = 'read' AND t.version = $1 AND t.sentences < m.num_segments)
     INSERT INTO "WordModelTitle" (media_id, status, queued_at)
     SELECT id, 'queued', now() FROM found
      WHERE (SELECT bool_or(s.status = 'ACTIVE' AND s.tokens IS NOT NULL)
                    AND max(s.created_at) < now() - make_interval(mins => $2)
               FROM "Segment" s WHERE s.media_id = found.id)
     ON CONFLICT (media_id) DO UPDATE SET status = 'queued', queued_at = now(), total = 0, done = 0`,
    [MODEL_VERSION, SETTLED_MINUTES],
  );
}

/** The next questions of the title that is half read, or of the next one in the queue. Null when there is none. Only the
 * holder of `MODEL_LOCK` asks, and no transaction stays open while the model answers. */
export async function claimBatch(db: Pick<DataSource, 'transaction'>): Promise<ClaimedBatch | null> {
  return db.transaction('REPEATABLE READ', async (tx) => {
    const [title]: Array<{ id: number; total: number; done: number }> = await tx.query(
      `SELECT media_id AS id, total, done FROM "WordModelTitle" WHERE status = 'queued'
        ORDER BY done > 0 DESC, queued_at, media_id LIMIT 1`,
    );
    if (!title) return null;
    const mediaId = title.id;
    try {
      return await tx.transaction(async (inner) => {
        if (title.total === 0) {
          const kept = await keptAnswers(inner, mediaId);
          if (kept || !(await prepareTitle(inner, mediaId))) {
            await saveReading(inner, mediaId, MODEL_VERSION, kept ?? []);
            return { mediaId };
          }
        }
        const [{ items }]: [{ items: Prompt[] }] = await inner.query(
          'SELECT prompts AS items FROM "WordModelBatch" WHERE media_id = $1 AND offset_n = $2',
          [mediaId, title.done],
        );
        const ticket = randomUUID();
        await inner.query(`UPDATE "WordModelTitle" SET status = 'reading', ticket = $2 WHERE media_id = $1`, [
          mediaId,
          ticket,
        ]);
        const words = [...new Set(items.flatMap((item) => item.opts))];
        return { ticket, items, dictionary: await describeWords(inner, words) };
      });
    } catch (error) {
      await tx.query(`UPDATE "WordModelTitle" SET status = 'failed' WHERE media_id = $1`, [mediaId]);
      return { mediaId, error };
    }
  });
}

/** What the model answers to each question: the place of its first choice, after the words "a name" and "no word", and how
 * certain it is. */
function wordsOf(items: readonly Prompt[], answers: unknown): ModelWord[] {
  check(Array.isArray(answers) && answers.length === items.length, 'The model did not answer everything');
  return items.flatMap((item, at): ModelWord[] => {
    const [choice, sure] = answers[at] ?? [];
    check(
      Number.isInteger(choice) && choice >= 0 && choice < item.opts.length + 2,
      'The model chose what is not there',
    );
    check(typeof sure === 'number' && sure >= 0 && sure <= 1, 'The model did not say how certain it is');
    const wordId = item.opts[choice] ?? null;
    if (sure < DOUBT || wordId === item.id) return [];
    const isName = choice === item.opts.length;
    return [{ segmentId: item.sid, start: item.b, surface: item.s, beforeId: item.id, wordId, isName, sure }];
  });
}

/** Keeps the answers of a batch, and with the last one the whole reading. False when it was not waiting for them. */
export async function saveBatch(
  db: Pick<DataSource, 'transaction'>,
  ticket: string,
  answers: unknown,
): Promise<boolean> {
  return db.transaction('REPEATABLE READ', async (tx) => {
    const [title]: Array<{ id: number; total: number; done: number; digest: string }> = await tx.query(
      `SELECT media_id AS id, total, done, digest FROM "WordModelTitle" WHERE ticket = $1 AND status = 'reading' FOR UPDATE`,
      [ticket],
    );
    if (!title) return false;
    const [{ items }]: [{ items: Prompt[] }] = await tx.query(
      'SELECT prompts AS items FROM "WordModelBatch" WHERE media_id = $1 AND offset_n = $2',
      [title.id, title.done],
    );
    await tx.query(`UPDATE "WordModelBatch" SET found = $3, prompts = '[]' WHERE media_id = $1 AND offset_n = $2`, [
      title.id,
      title.done,
      JSON.stringify(wordsOf(items, answers)),
    ]);
    const done = title.done + items.length;
    if (done < title.total) {
      await tx.query(
        `UPDATE "WordModelTitle" SET status = 'queued', ticket = NULL, problem = NULL, done = $2 WHERE media_id = $1`,
        [title.id, done],
      );
    } else if ((await digest(tx, title.id)) === title.digest) {
      const batches: Array<{ found: ModelWord[] }> = await tx.query(
        'SELECT found FROM "WordModelBatch" WHERE media_id = $1 ORDER BY offset_n',
        [title.id],
      );
      await saveReading(
        tx,
        title.id,
        MODEL_VERSION,
        batches.flatMap(({ found }) => found),
      );
    } else {
      // Its sentences changed meanwhile: from the start again.
      await tx.query('DELETE FROM "WordModelBatch" WHERE media_id = $1', [title.id]);
      await tx.query(
        `UPDATE "WordModelTitle" SET status = 'queued', ticket = NULL, digest = NULL, total = 0, done = 0 WHERE media_id = $1`,
        [title.id],
      );
    }
    return true;
  });
}

export async function failBatch(db: Pick<DataSource, 'query'>, ticket: string): Promise<void> {
  await db.query(
    `UPDATE "WordModelTitle" SET status = 'failed', ticket = NULL WHERE ticket = $1 AND status = 'reading'`,
    [ticket],
  );
}

/** The model did not answer: the same is asked again later. */
export async function putOff(db: Pick<DataSource, 'query'>, ticket: string, problem: ModelProblem): Promise<void> {
  await db.query(
    `UPDATE "WordModelTitle" SET status = 'queued', ticket = NULL, problem = $2 WHERE ticket = $1 AND status = 'reading'`,
    [ticket, problem],
  );
}

/** What was being asked when the server was closed is asked again. */
export async function resumeReading(db: Pick<DataSource, 'query'>): Promise<void> {
  await db.query(`UPDATE "WordModelTitle" SET status = 'queued', ticket = NULL WHERE status = 'reading'`);
}
