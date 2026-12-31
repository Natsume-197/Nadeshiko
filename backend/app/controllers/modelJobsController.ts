import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { Request, Response } from 'express';
import type { EntityManager } from 'typeorm';
import { recordOf } from '@brigadasos/nadeshiko-shared/records';
import { InvalidRequestError } from '@app/errors';
import { AppDataSource as db } from '@config/database';
import { wordSummaries } from '@app/services/dictionary/vocabulary';
import { prepareRelease } from '@app/services/admin/modelRelease';
import { digest, prompts, type Prompt } from '@app/services/admin/modelPrompts';
import { publish } from '@app/services/admin/publishModel';
import type { FoundSaidWord } from '@app/services/search/segmentDocument/saidWords';
import { titleOf } from './adminSaidWordsController';

const hash = (s: string) => createHash('sha256').update(s).digest('hex');
const size = 48;
interface Job {
  id: number;
  media_id: number;
  digest: string;
  status: string;
  release_id: number;
  total: number;
  done: number;
}
function check(ok: unknown, message = 'Invalid job transition'): asserts ok {
  if (!ok) throw new InvalidRequestError(message);
}
export async function modelStatus(_req: Request, res: Response) {
  const jobs =
    await db.query(`SELECT j.id,m.public_id media,coalesce(nullif(m.english_name,''),m.romaji_name,m.japanese_name) title,
 j.status,j.done,j.total,j.release_id release,j.worker_id worker,j.created_at created,
 coalesce(j.lease_until<now(),false) expired
 FROM "WordModelJob" j JOIN "Media" m ON m.id=j.media_id
 WHERE j.status NOT IN ('applied','rejected','cancelled') OR j.id IN (SELECT id FROM "WordModelJob" ORDER BY id DESC LIMIT 100) ORDER BY j.id DESC`);
  const workers =
    await db.query(`SELECT id,name,last_seen AS "lastSeen",coalesce(last_seen>now()-interval '90 seconds',false)
 OR EXISTS(SELECT FROM "WordModelJob" WHERE worker_id=w.id AND status='running' AND lease_until>now()) online
 FROM "WordModelWorker" w WHERE revoked_at IS NULL ORDER BY id`);
  res.json({ jobs, workers });
}
async function release(tx: EntityManager, j: Job, apply?: number) {
  check(j.digest === (await digest(tx, j.media_id)), 'Title changed. Discard this job and analyze again.');
  const batches: { predictions: FoundSaidWord[] }[] = await tx.query(
    'SELECT predictions FROM "WordModelBatch" WHERE job=$1 ORDER BY offset_n',
    [j.id],
  );
  check(batches.length === Math.ceil(j.total / size) && batches.every((b) => Array.isArray(b.predictions)));
  return prepareRelease(
    tx,
    [j.media_id],
    'v1',
    batches.flatMap((b) => b.predictions),
    apply,
  );
}
async function finish(tx: EntityManager, id: number, status: string) {
  await tx.query('UPDATE "WordModelJob" SET status=$2,ticket=NULL,lease_until=NULL WHERE id=$1', [id, status]);
  await tx.query('DELETE FROM "WordModelBatch" WHERE job=$1', [id]);
}
export async function modelAction(req: Request, res: Response) {
  const { action, id, name, media, preview } = recordOf(req.body);
  if (action === 'register') {
    check(typeof name === 'string' && name.trim() && name.length <= 80);
    const token = randomBytes(32).toString('hex');
    await db.query('INSERT INTO "WordModelWorker"(name,token_hash) VALUES($1,$2)', [name.trim(), hash(token)]);
    res.json({ token });
    return;
  }
  if (action === 'queue') {
    const mid = await titleOf(media);
    const job = await db.transaction('REPEATABLE READ', async (tx) => {
      const fingerprint = await digest(tx, mid);
      check(fingerprint, 'No parsed segments');
      const [row] = await tx.query(
        `INSERT INTO "WordModelJob"(media_id,total,digest) VALUES($1,0,$2) ON CONFLICT DO NOTHING RETURNING id`,
        [mid, fingerprint],
      );
      check(row, 'Title already queued');
      const items = await prompts(tx, mid);
      check(items.length, 'No eligible words');
      for (let n = 0; n < items.length; n += size)
        await tx.query('INSERT INTO "WordModelBatch"(job,offset_n,prompts) VALUES($1,$2,$3)', [
          row.id,
          n,
          JSON.stringify(items.slice(n, n + size)),
        ]);
      await tx.query('UPDATE "WordModelJob" SET total=$2 WHERE id=$1', [row.id, items.length]);
      return row.id;
    });
    res.json({ id: job });
    return;
  }
  check(typeof id === 'number' && Number.isSafeInteger(id));
  const index = await db.transaction('REPEATABLE READ', async (tx) => {
    if (action === 'revoke') {
      await tx.query('UPDATE "WordModelWorker" SET revoked_at=now() WHERE id=$1', [id]);
      await tx.query(
        `UPDATE "WordModelJob" SET status='queued',ticket=NULL,worker_id=NULL,lease_until=NULL WHERE worker_id=$1 AND status='running'`,
        [id],
      );
      return;
    }
    const [j]: Job[] = await tx.query('SELECT * FROM "WordModelJob" WHERE id=$1 FOR UPDATE', [id]);
    check(j);
    if (action === 'reject' && j.status === 'review') {
      check(j.release_id === preview);
      await tx.query('DELETE FROM "WordModelRelease" WHERE id=$1 AND applied_at IS NULL', [preview]);
      return finish(tx, id, 'rejected');
    }
    if (action === 'approve' && j.status === 'review') {
      check(j.release_id === preview);
      await release(tx, j, j.release_id);
    } else if (action === 'retry' && j.status === 'indexing') {
      const [row] = await tx.query('SELECT lease_until<now() ok FROM "WordModelJob" WHERE id=$1', [id]);
      check(row.ok);
    } else {
      if (action === 'cancel' && ['queued', 'running', 'paused', 'failed'].includes(j.status))
        return finish(tx, id, 'cancelled');
      const pause = action === 'pause' && ['queued', 'running'].includes(j.status);
      check(pause || (action === 'resume' && j.status === 'paused') || (action === 'retry' && j.status === 'failed'));
      await tx.query('UPDATE "WordModelJob" SET status=$2,worker_id=NULL,ticket=NULL,lease_until=NULL WHERE id=$1', [
        id,
        pause ? 'paused' : 'queued',
      ]);
      return;
    }
    await tx.query(`UPDATE "WordModelJob" SET status='indexing',lease_until=now()+interval '10 minutes' WHERE id=$1`, [
      id,
    ]);
    return j.release_id;
  });
  if (index) {
    try {
      const [r] = await db.query('SELECT indexed_at FROM "WordModelRelease" WHERE id=$1', [index]);
      if (!r.indexed_at) await publish(index);
      await db.transaction((tx) => finish(tx, id, 'applied'));
    } catch (err) {
      await db.query(`UPDATE "WordModelJob" SET lease_until=now() WHERE id=$1 AND status='indexing'`, [id]);
      throw err;
    }
  }
  res.json({ ok: true });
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
export async function modelWorker(req: Request, res: Response) {
  const { action, ticket, scores } = recordOf(req.body);
  const token = req.get('X-Model-Worker');
  if (!token) {
    res.sendStatus(401);
    return;
  }
  const response = await db.transaction('REPEATABLE READ', async (tx) => {
    const [worker] = await tx.query(
      'SELECT id FROM "WordModelWorker" WHERE token_hash=$1 AND revoked_at IS NULL FOR UPDATE',
      [hash(token)],
    );
    if (!worker) return null;
    await tx.query('UPDATE "WordModelWorker" SET last_seen=now() WHERE id=$1', [worker.id]);
    if (action === 'poll') {
      const [j] = await tx.query(
        `SELECT id,done FROM "WordModelJob" WHERE status='queued' OR (status='running' AND (lease_until<now() OR worker_id=$1))
 ORDER BY (worker_id=$1) DESC NULLS LAST,id LIMIT 1 FOR UPDATE SKIP LOCKED`,
        [worker.id],
      );
      if (!j) return { idle: true };
      const next = randomUUID();
      await tx.query(
        `UPDATE "WordModelJob" SET status='running',worker_id=$2,ticket=$3,lease_until=now()+interval '5 minutes' WHERE id=$1`,
        [j.id, worker.id, next],
      );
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
      return { job: j.id, ticket: next, items: batch.prompts, dictionary, version: 'v1' };
    }
    check(typeof ticket === 'string' && (action === 'submit' || action === 'fail'));
    const [j]: Job[] = await tx.query(
      `SELECT * FROM "WordModelJob" WHERE worker_id=$1 AND ticket::text=$2 AND status='running' AND lease_until>now() FOR UPDATE`,
      [worker.id, ticket],
    );
    if (!j) return { stale: true };
    if (action === 'fail') {
      await tx.query(`UPDATE "WordModelJob" SET status='failed',ticket=NULL,lease_until=NULL WHERE id=$1`, [j.id]);
      return { failed: true };
    }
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
  if (!response) {
    res.sendStatus(401);
    return;
  }
  res.json(response);
}
