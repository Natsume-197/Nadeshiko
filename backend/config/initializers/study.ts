import { AppDataSource } from '@config/database';
import { logger } from '@config/log';
import { catalogCoverage } from '@app/services/media/catalogCoverage';
import { prepareStudy } from '@app/services/study/sources';
import type { RuntimeInitializer } from './types';

/** A deploy waits this long (ms) for it, so the readers who come at once to a new server find it ready. Past that, or
 * without Elasticsearch, it starts all the same and the first of them wait. */
const PATIENCE_MS = 15_000;

export const studyInitializer: RuntimeInitializer = {
  name: 'study',
  initialize: async () => {
    const started = Date.now();
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<string>((resolve) => {
      timer = setTimeout(resolve, PATIENCE_MS, 'late');
    });
    const prepared = Promise.all([prepareStudy(AppDataSource), catalogCoverage.prepare(AppDataSource)]).then(
      () => 'ready',
      (error: unknown) => {
        logger.warn({ err: error }, 'Could not prepare the study area; the first readers will wait for it');
        return 'failed';
      },
    );
    const result = await Promise.race([prepared, late]);
    clearTimeout(timer);
    logger.info({ result, ms: Date.now() - started }, 'Study area prepared');
  },
};
