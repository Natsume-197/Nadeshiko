import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DataSource, QueryRunner } from 'typeorm';
import { DATA_SYNC_LOCK_KEY } from '@app/services/derivedData/lock';
import { SimilarityRebuildBusyError, runSimilarityJob } from '@app/services/media/similarity/worker';
import { setupTestSuite, TestDataSource } from '../../helpers/setup';

setupTestSuite();

const holders: QueryRunner[] = [];

/** A connection of its own: the suite hands every `createQueryRunner` call one shared session, and advisory locks are
 * re-entrant within a session, so a lock held there would never look taken. */
function session(): QueryRunner {
  return TestDataSource.driver.createQueryRunner('master');
}

const ds = { createQueryRunner: session } as unknown as DataSource;

afterEach(async () => {
  while (holders.length > 0) {
    const holder = holders.pop()!;
    await holder.query(`SELECT pg_advisory_unlock(${DATA_SYNC_LOCK_KEY})`);
    await holder.release();
  }
});

/** Another session holding the derived-data lock, as a running `data:sync` does. */
async function holdLock(): Promise<void> {
  const holder = session();
  await holder.connect();
  await holder.query(`SELECT pg_advisory_lock(${DATA_SYNC_LOCK_KEY})`);
  holders.push(holder);
}

async function lockIsFree(): Promise<boolean> {
  const probe = session();
  await probe.connect();
  try {
    const [row]: Array<{ locked: boolean }> = await probe.query(
      `SELECT pg_try_advisory_lock(${DATA_SYNC_LOCK_KEY}) AS locked`,
    );
    if (row?.locked) await probe.query(`SELECT pg_advisory_unlock(${DATA_SYNC_LOCK_KEY})`);
    return row?.locked === true;
  } finally {
    await probe.release();
  }
}

describe('runSimilarityJob', () => {
  it('rebuilds while holding the derived-data lock, then lets it go', async () => {
    let heldDuringRebuild: boolean | null = null;
    const rebuild = vi.fn(async () => {
      heldDuringRebuild = !(await lockIsFree());
    });

    await runSimilarityJob(ds, rebuild);

    expect(rebuild).toHaveBeenCalledTimes(1);
    expect(heldDuringRebuild).toBe(true);
    expect(await lockIsFree()).toBe(true);
  });

  it('leaves the job for a retry while a data:sync holds the lock', async () => {
    await holdLock();
    const rebuild = vi.fn(async () => undefined);

    await expect(runSimilarityJob(ds, rebuild)).rejects.toBeInstanceOf(SimilarityRebuildBusyError);

    expect(rebuild).not.toHaveBeenCalled();
  });

  it('lets the lock go when the rebuild fails, and fails the job', async () => {
    await expect(
      runSimilarityJob(ds, async () => {
        throw new Error('media:similar exited with SIGKILL');
      }),
    ).rejects.toThrow('SIGKILL');

    expect(await lockIsFree()).toBe(true);
  });
});
