import { randomUUID } from 'node:crypto';
import type { Request, Response } from 'express';
import type { EntityManager } from 'typeorm';
import { recordOf } from '@brigadasos/nadeshiko-shared/records';
import { InvalidRequestError } from '@app/errors';
import { AppDataSource as db } from '@config/database';
import { publish } from '@app/services/admin/publishModel';
import { modelLock, release, type Job } from '@app/services/admin/modelQueue';
import { titleOf } from './adminSaidWordsController';

function check(ok: unknown, message = 'Invalid job transition'): asserts ok {
  if (!ok) throw new InvalidRequestError(message);
}
export async function modelStatus(_req: Request, res: Response) {
  const jobs = await db.query(`WITH recent AS (
      SELECT id, run_id FROM "WordModelJob" ORDER BY id DESC LIMIT 100
    ), visible AS (
      SELECT id, run_id FROM "WordModelJob" WHERE status NOT IN ('applied','rejected','cancelled')
      UNION ALL SELECT id,run_id FROM recent
    ) SELECT j.id,m.public_id media,coalesce(nullif(m.english_name,''),m.romaji_name,m.japanese_name) title,
 j.run_id "runId",j.version,j.status,j.done,j.total,j.release_id release,j.created_at created,
 coalesce(j.lease_until<now(),false) expired
 FROM "WordModelJob" j JOIN "Media" m ON m.id=j.media_id
 WHERE j.run_id IN (SELECT run_id FROM visible WHERE run_id IS NOT NULL)
 OR j.id IN (SELECT id FROM visible) ORDER BY j.id DESC`);
  const [state] = await db.query(
    `SELECT EXISTS(SELECT FROM pg_locks WHERE locktype='advisory' AND granted AND classid=0 AND objid=$1 AND objsubid=1 AND database=(SELECT oid FROM pg_database WHERE datname=current_database())) online`,
    [modelLock],
  );
  res.json({ jobs, online: state.online });
}
async function finish(tx: EntityManager, id: number, status: string) {
  await tx.query('UPDATE "WordModelJob" SET status=$2,ticket=NULL,lease_until=NULL WHERE id=$1', [id, status]);
  await tx.query('DELETE FROM "WordModelBatch" WHERE job=$1', [id]);
}
export async function modelAction(req: Request, res: Response) {
  const { action, id, media, preview, runId, version } = recordOf(req.body);
  if (action === 'queueRun') {
    check(version === 'v1', 'Unsupported model');
    check(Array.isArray(media) && media.length > 0 && media.every((id) => typeof id === 'string' && id.length <= 64));
    const requested = [...new Set(media)];
    const group = randomUUID();
    // Persist the selection only. The local process prepares one title at a time, even if the browser closes.
    const rows: { id: number }[] = await db.query(
      `INSERT INTO "WordModelJob"(media_id,total,digest,run_id,version)
 SELECT m.id,0,'',$2,$3 FROM "Media" m
 WHERE m.public_id=ANY($1::text[]) AND EXISTS(SELECT FROM "Segment" s WHERE s.media_id=m.id AND s.status='ACTIVE' AND s.tokens IS NOT NULL)
 AND NOT EXISTS(SELECT FROM "WordModelRelease" r WHERE m.id=ANY(r.media_ids) AND r.indexed_at IS NULL
 AND NOT EXISTS(SELECT FROM "WordModelRelease" newer WHERE newer.id>r.id AND m.id=ANY(newer.media_ids)))
 ORDER BY m.id ON CONFLICT DO NOTHING RETURNING id`,
      [requested, group, version],
    );
    res.json({ runId: rows.length ? group : null, queued: rows.length, skipped: requested.length - rows.length });
    return;
  }
  if (typeof action === 'string' && ['pauseRun', 'resumeRun', 'cancelRun', 'retryRun'].includes(action)) {
    check(typeof runId === 'string' && /^[a-f0-9-]{36}$/.test(runId));
    const states =
      action === 'pauseRun'
        ? ['running', 'queued']
        : action === 'resumeRun'
          ? ['paused']
          : action === 'retryRun'
            ? ['failed']
            : ['queued', 'running', 'paused', 'failed'];
    const target = action === 'pauseRun' ? 'paused' : action === 'cancelRun' ? 'cancelled' : 'queued';
    await db.transaction(async (tx) => {
      await tx.query(
        `UPDATE "WordModelJob" SET status=$2,lease_until=NULL,ticket=NULL WHERE run_id=$1 AND status=ANY($3::text[])`,
        [runId, target, states],
      );
      if (target === 'cancelled')
        await tx.query(
          `DELETE FROM "WordModelBatch" WHERE job IN(SELECT id FROM "WordModelJob" WHERE run_id=$1 AND status='cancelled')`,
          [runId],
        );
    });
    res.json({ ok: true });
    return;
  }
  if (action === 'queue') {
    const mid = await titleOf(media);
    const job = await db.transaction('REPEATABLE READ', async (tx) => {
      const [row] = await tx.query(
        `INSERT INTO "WordModelJob"(media_id,total,digest) VALUES($1,0,$2) ON CONFLICT DO NOTHING RETURNING id`,
        [mid, ''],
      );
      check(row, 'Title already queued');

      return row.id;
    });
    res.json({ id: job });
    return;
  }
  check(typeof id === 'number' && Number.isSafeInteger(id));
  const index = await db.transaction('REPEATABLE READ', async (tx) => {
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
      await tx.query('UPDATE "WordModelJob" SET status=$2,ticket=NULL,lease_until=NULL WHERE id=$1', [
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
