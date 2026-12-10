import '@config/boot';
import { parseArgs } from 'node:util';
import { AppDataSource } from '@config/database';
import { fillMissingSynopses } from '@app/services/media/synopsis';
import { runWithDatabase } from './lib/runWithDatabase';

/** Give every title without a synopsis the one its external ids point to (`app/services/media/synopsis.ts`).
 * `data:sync` runs it while any is missing; safe to rerun.
 *
 *   npm run media:synopses [-- --dry-run]
 */
const { values } = parseArgs({ options: { 'dry-run': { type: 'boolean', default: false } } });

runWithDatabase('media:synopses', async () => {
  await AppDataSource.initialize();
  await fillMissingSynopses(AppDataSource, { dryRun: values['dry-run'] ?? false });
});
