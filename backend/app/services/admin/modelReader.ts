import { setTimeout as sleep } from 'node:timers/promises';
import type { DataSource, QueryRunner } from 'typeorm';
import { logger } from '@config/log';
import { askModel, isModelConnected, ModelProblemError } from './modelAnswers';
import {
  claimBatch,
  failBatch,
  publishTitle,
  putOff,
  queueNewTitles,
  resumeReading,
  saveBatch,
  titleToPublish,
} from './modelReading';
import { MODEL_LOCK, MODEL_VERSION, stopTitles } from './modelTitles';

/** Reads the titles that are queued, one after the other. It runs in the `jobs` role (`bin/similarityWorker.ts`), and with the
 * site in a computer. A PostgreSQL lock keeps a second one waiting, as while a release takes the place of the last one. */

const LOOK_MS = 2_000;
const LOOK_FOR_NEW_MS = 60_000;
const LOCKED_MS = 15_000;
/** How long to wait when the model does not answer. After the last one nothing more is asked: a GPU that starts only to fail
 * is paid too. */
const WAITS_MS = [5_000, 20_000, 60_000, 180_000];

interface Options {
  signal: AbortSignal;
  /** Something heavier is running in the same container. */
  isBusy?: () => boolean;
  /** There is nothing more to read for now. */
  onRest?: () => void;
}

async function readQueued(db: DataSource, { signal, isBusy, onRest }: Options): Promise<void> {
  let failures = 0;
  let isResting = true;
  let lookedForNew = 0;
  const rest = (ms: number) => sleep(ms, undefined, { signal }).catch(() => undefined);

  await resumeReading(db);
  while (!signal.aborted) {
    if (isBusy?.()) {
      await rest(LOOK_MS);
      continue;
    }
    if (Date.now() - lookedForNew > LOOK_FOR_NEW_MS) {
      lookedForNew = Date.now();
      await queueNewTitles(db);
    }

    const read = await titleToPublish(db);
    if (read !== null) {
      await publishTitle(db, read);
      logger.info({ mediaId: read }, 'the word model read a title');
      continue;
    }

    const batch = await claimBatch(db);
    if (!batch) {
      if (!isResting) onRest?.();
      isResting = true;
      await rest(LOOK_MS);
      continue;
    }
    isResting = false;
    if (!('ticket' in batch)) {
      if (batch.error) logger.error({ err: batch.error, mediaId: batch.mediaId }, 'a title could not be prepared');
      continue;
    }

    try {
      await saveBatch(db, batch.ticket, await askModel(MODEL_VERSION, batch, signal));
      failures = 0;
    } catch (error) {
      if (signal.aborted) return;
      logger.error({ err: error }, 'the word model could not read');
      if (!(error instanceof ModelProblemError)) {
        await failBatch(db, batch.ticket);
        continue;
      }
      const wait = error.problem === 'key' ? undefined : WAITS_MS[failures++];
      if (wait === undefined) {
        failures = 0;
        await stopTitles(db, error.problem);
        continue;
      }
      await putOff(db, batch.ticket, error.problem);
      await rest(wait);
    }
  }
}

/** Until it is told to stop. Does nothing where the model is not connected. */
export async function readTitles(db: DataSource, options: Options): Promise<void> {
  const { signal } = options;
  if (!isModelConnected()) return;
  let session: QueryRunner | undefined;
  while (!signal.aborted) {
    try {
      session = db.createQueryRunner();
      const [{ acquired }] = await session.query('SELECT pg_try_advisory_lock($1::bigint) AS acquired', [MODEL_LOCK]);
      if (acquired) await readQueued(db, options);
    } catch (error) {
      if (!signal.aborted) logger.error({ err: error }, 'reading titles stopped, and starts again soon');
    } finally {
      await session?.query('SELECT pg_advisory_unlock_all()').catch(() => undefined);
      await session?.release().catch(() => undefined);
    }
    await sleep(LOCKED_MS, undefined, { signal }).catch(() => undefined);
  }
}
