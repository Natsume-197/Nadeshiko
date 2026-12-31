import '@config/boot';
import { AppDataSource } from '@config/database';
import { fitReaders } from '@app/services/study/memoryFit';
import { runWithDatabase } from './lib/runWithDatabase';

/** Fits the study weights of the readers with enough new answers, or who ask for it (`app/services/study/memoryFit.ts`).
 * The `jobs` role runs it when there is somebody (`app/workers/studyMemoryQueue.ts`); safe to rerun.
 *
 *   npm run study:fit
 */

/** After this long nobody else gets their turn until the next hour. */
const FIT_FOR_MS = 30 * 60_000;

// The API shares these processors: the native library may not take them all.
process.env.RAYON_NUM_THREADS = '2';

runWithDatabase('study:fit', async () => {
  await AppDataSource.initialize();
  await fitReaders(AppDataSource, Date.now() + FIT_FOR_MS);
});
