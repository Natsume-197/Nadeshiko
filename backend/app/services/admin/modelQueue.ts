import { randomUUID } from 'node:crypto';
import type { EntityManager } from 'typeorm';
import { InvalidRequestError } from '@app/errors';
import { wordSummaries } from '@app/services/dictionary/vocabulary';
import { prepareRelease } from './modelRelease';
import { digest, prompts, type Prompt } from './modelPrompts';
import type { FoundSaidWord } from '@app/services/search/segmentDocument/saidWords';

export const modelLock = 18260523;
const size = 48;
export interface Job {
  id: number;
  media_id: number;
  version: string;
  digest: string;
  status: string;
  release_id: number;
  total: number;
  done: number;
}
function check(ok: unknown, message = 'Invalid job transition'): asserts ok {
  if (!ok) throw new InvalidRequestError(message);
}
export async function release(tx: EntityManager, j: Job, apply?: number) {
  check(j.digest === (await digest(tx, j.media_id)), 'Title changed. Discard this job and analyze again.');
  const batches: { predictions: FoundSaidWord[] }[] = await tx.query(
    'SELECT predictions FROM "WordModelBatch" WHERE job=$1 ORDER BY offset_n',
    [j.id],
  );
  check(batches.length === Math.ceil(j.total / size) && batches.every((b) => Array.isArray(b.predictions)));
  return prepareRelease(
    tx,
    [j.media_id],
    j.version,
    batches.flatMap((b) => b.predictions),
    apply,
  );
}
async function prepareTitle(tx: EntityManager, mid: number, job: number) {
  const fingerprint = await digest(tx, mid);
  check(fingerprint, 'No parsed segments');
  const items = await prompts(tx, mid);
  check(items.length, 'No eligible words');
  for (let n = 0; n < items.length; n += size)
    await tx.query('INSERT INTO "WordModelBatch"(job,offset_n,prompts) VALUES($1,$2,$3)', [
      job,
      n,
      JSON.stringify(items.slice(n, n + size)),
    ]);
  await tx.query('UPDATE "WordModelJob" SET total=$2,digest=$3 WHERE id=$1', [job, items.length, fingerprint]);
}
function predictions(items: Prompt[], scores: unknown) {
  check(Array.isArray(scores) && scores.length === items.length, 'Incomplete batch');
  const words: FoundSaidWord[] = [];
  for (const [n, q] of items.entries()) {
    const pair = scores[n];
    check(Array.isArray(pair) && pair.length === 2);
    const [top, sure] = pair;
    check(
      Number.isInteger(top) && top >= 0 && top < q.opts.length + 2 && Number.isFinite(sure) && sure >= 0 && sure <= 1,
    );
    const wordId = q.opts[top] ?? null;
    if (sure >= 0.997 && wordId !== q.id)
      words.push({
        segmentId: q.sid,
        start: q.b,
        surface: q.s,
        beforeId: q.id,
        wordId,
        isName: top === q.opts.length,
        sure,
      });
  }
  return words;
}

// Called under the singleton advisory lock, outside of the HTTP server.
// No database transaction spans Python inference. Pausing invalidates its ticket.
export async function claimModelBatch(manager: EntityManager) {
  return manager.transaction('REPEATABLE READ', async (tx) => {
    const [j]: Job[] = await tx.query(`SELECT * FROM "WordModelJob" WHERE version='v1' AND status='queued'
 ORDER BY (done>0) DESC,id LIMIT 1 FOR UPDATE SKIP LOCKED`);
    if (!j) return null;
    try {
      return await tx.transaction(async (tx) => {
        if (!j.total) await prepareTitle(tx, j.media_id, j.id);
        const ticket = randomUUID();
        await tx.query(`UPDATE "WordModelJob" SET status='running',ticket=$2 WHERE id=$1`, [j.id, ticket]);
        const [batch] = await tx.query('SELECT prompts FROM "WordModelBatch" WHERE job=$1 AND offset_n=$2', [
          j.id,
          j.done,
        ]);
        const ids: number[] = batch.prompts.flatMap((q: Prompt) => q.opts);
        const kana: { word_id: number; uk: boolean }[] = await tx.query(
          `SELECT DISTINCT ON(word_id) word_id,'uk'=ANY(misc) uk FROM dict.sense WHERE word_id=ANY($1::int[]) AND lang='eng' ORDER BY word_id,idx`,
          [ids],
        );
        const usuallyKana = new Set(kana.filter((r) => r.uk).map((r) => r.word_id));
        const dictionary = (await wordSummaries(tx, ids, 'en')).map((w) => ({
          id: w.id,
          h: w.headword,
          r: w.reading ?? '',
          g: w.gloss ?? '',
          uk: usuallyKana.has(w.id),
        }));

        return { job: j.id, ticket, items: batch.prompts as Prompt[], dictionary, version: j.version };
      });
    } catch (error) {
      await tx.query(`UPDATE "WordModelJob" SET status='failed' WHERE id=$1`, [j.id]);
      return { error, job: j.id };
    }
  });
}
export async function failModelBatch(manager: EntityManager, ticket: string) {
  await manager.query(`UPDATE "WordModelJob" SET status='failed',ticket=NULL WHERE ticket=$1 AND status='running'`, [
    ticket,
  ]);
}
export async function saveModelBatch(manager: EntityManager, ticket: string, scores: unknown) {
  return manager.transaction('REPEATABLE READ', async (tx) => {
    const [j]: Job[] = await tx.query(`SELECT * FROM "WordModelJob" WHERE ticket=$1 AND status='running' FOR UPDATE`, [
      ticket,
    ]);
    if (!j) return { stale: true };
    const [batch] = await tx.query('SELECT prompts FROM "WordModelBatch" WHERE job=$1 AND offset_n=$2', [j.id, j.done]);
    const words = predictions(batch.prompts, scores);
    await tx.query(`UPDATE "WordModelBatch" SET predictions=$3,prompts='[]' WHERE job=$1 AND offset_n=$2`, [
      j.id,
      j.done,
      JSON.stringify(words),
    ]);
    const done = j.done + batch.prompts.length;
    const review = done === j.total ? await release(tx, j) : null;
    await tx.query(
      'UPDATE "WordModelJob" SET done=$2,status=$3,release_id=$4,ticket=NULL,lease_until=NULL WHERE id=$1',
      [j.id, done, review ? 'review' : 'queued', review?.id ?? null],
    );
    return { done, complete: !!review };
  });
}
