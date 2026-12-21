import '@config/boot';
import { parseArgs } from 'node:util';
import { AppDataSource } from '@config/database';
import { logger } from '@config/log';
import { refreshAllEpisodeFigures } from '@app/services/media/episodeFigures';
import { runWithDatabase } from './lib/runWithDatabase';

/** Store every episode's figures per title (`app/services/media/episodeFigures.ts`), so the title page reads them.
 * By default only titles with none, or built against another frequency list; `--all` rebuilds every title.
 * `data:sync` runs it (`episode_figures`); safe to rerun.
 *
 *   npm run media:episode-figures [-- --all]
 */
const { values } = parseArgs({ options: { all: { type: 'boolean', default: false } } });

runWithDatabase('media:episode-figures', async () => {
  await AppDataSource.initialize();
  const result = await refreshAllEpisodeFigures(AppDataSource, { onlyPending: !values.all });
  logger.info(result, 'episode figures stored');
  if (result.failed > 0) throw new Error(`${result.failed} title(s) failed; they stay pending for the next run`);
});
