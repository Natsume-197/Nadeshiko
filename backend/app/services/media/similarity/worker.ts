import type { DataSource } from 'typeorm';
import { DATA_SYNC_LOCK_KEY } from '@app/services/derivedData/lock';

/**
 * One similar-titles job on the `jobs` role (`bin/similarityWorker.ts`), sent when a title is added, reindexed, edited
 * or deleted (`app/workers/mediaSimilarityQueue.ts`). The rebuild runs as a child process: the embedding model's
 * memory goes back when it exits, and an out-of-memory kill takes the child, not the worker.
 */

export class SimilarityRebuildBusyError extends Error {
  constructor() {
    super('A data:sync or another rebuild holds the derived-data lock; pg-boss retries the job later');
    this.name = 'SimilarityRebuildBusyError';
  }
}

/** Run `rebuild` while holding the derived-data lock. Throws when it is taken, so pg-boss retries the job later. */
export async function runSimilarityJob(ds: DataSource, rebuild: () => Promise<void>): Promise<void> {
  const lock = ds.createQueryRunner();
  await lock.connect();
  try {
    const [row]: Array<{ locked: boolean }> = await lock.query(
      `SELECT pg_try_advisory_lock(${DATA_SYNC_LOCK_KEY}) AS locked`,
    );
    if (!row?.locked) throw new SimilarityRebuildBusyError();
    try {
      await rebuild();
    } finally {
      await lock.query(`SELECT pg_advisory_unlock(${DATA_SYNC_LOCK_KEY})`).catch(() => undefined);
    }
  } finally {
    await lock.release();
  }
}
