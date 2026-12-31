import type { PgBoss } from 'pg-boss';
import { AppDataSource } from '@config/database';
import { askForFit, giveUp, readersToFit } from '@app/services/study/memoryFit';
import { runNode } from '@lib/runNode';
import { getPgBoss } from './pgBossClient';
import { STUDY_MEMORY_QUEUE } from './queueNames';
import { instrumentedHandler } from './workerInstrumentation';

/**
 * Fitting the scheduling weights to each reader's answers. The web schedules it, and sends a job more when a reader asks
 * for it; the `jobs` role works it (`bin/similarityWorker.ts`), because training takes a processor for a while.
 */

/** Once an hour, away from the nightly sweeps' minutes. */
export const STUDY_MEMORY_CRON = '40 * * * *';

/** pg-boss measures these in seconds. */
export const STUDY_MEMORY_QUEUE_OPTIONS = {
  retryLimit: 0,
  retryDelay: 0,
  expireInSeconds: 3000,
  retentionSeconds: 3600,
};

/** What `npm run study:fit` runs. */
const FIT_STUDY_MEMORY = ['--max-old-space-size=512', '--import', 'tsx', 'bin/fitStudyMemory.ts'];
/** Less than the time its job has, so that there are never two. */
const FIT_LIMIT_MS = 45 * 60_000;

/** Has this reader looked at as soon as possible. */
export async function requestStudyFit(userId: number): Promise<void> {
  await askForFit(AppDataSource, userId);
  try {
    await getPgBoss().send(STUDY_MEMORY_QUEUE, {});
  } catch (error) {
    await giveUp(AppDataSource, userId);
    throw error;
  }
}

/** Looks at whoever needs it, in one process for all of them: it trains with native code. False when it is nobody. */
export async function runStudyFit(signal?: AbortSignal): Promise<boolean> {
  if ((await readersToFit(AppDataSource)).length === 0) return false;
  try {
    await runNode(FIT_STUDY_MEMORY, { timeoutMs: FIT_LIMIT_MS, signal });
  } catch (error) {
    await giveUp(AppDataSource);
    throw error;
  }
  return true;
}

/** For the computer of a developer, where there is no `jobs` role. */
export async function registerStudyMemoryWorker(boss: PgBoss): Promise<void> {
  await boss.work(
    STUDY_MEMORY_QUEUE,
    { batchSize: 1 },
    instrumentedHandler(STUDY_MEMORY_QUEUE, async () => {
      await runStudyFit();
    }),
  );
}
