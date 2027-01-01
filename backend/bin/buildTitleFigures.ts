import '@config/boot';
import { parseArgs } from 'node:util';
import { AppDataSource } from '@config/database';
import { logger } from '@config/log';
import { refreshAllStoredFigures } from '@app/services/media/storedFigures';
import { runWithDatabase } from './lib/runWithDatabase';

/** Store each title's grammar counts, reference vocabulary charts and words (`app/services/media/storedFigures.ts`), so
 * a visit reads them. By default only titles with none or out-of-date ones; `--all` goes over every title, and
 * keeps the figures of an opened episode that would come out the same. `data:sync` runs it (`title_figures`); safe to
 * rerun.
 *
 *   npm run media:title-figures [-- --all]
 */
const { values } = parseArgs({ options: { all: { type: 'boolean', default: false } } });

runWithDatabase('media:title-figures', async () => {
  await AppDataSource.initialize();
  const result = await refreshAllStoredFigures(AppDataSource, { onlyPending: !values.all });
  logger.info(result, 'title figures stored');
  if (result.failed > 0) throw new Error(`${result.failed} title(s) failed; they stay pending for the next run`);
});
