import '@config/boot';
import { parseArgs } from 'node:util';
import { AppDataSource } from '@config/database';
import { fillMissingTags } from '@app/services/media/tags';
import { runWithDatabase } from './lib/runWithDatabase';

/** Fill spoiler-free descriptive tags on titles (`app/services/media/tags.ts`).
 * `data:sync` runs it before `media_similarity`; safe to rerun.
 *
 *   npm run media:tags [-- --dry-run]
 */
const { values } = parseArgs({ options: { 'dry-run': { type: 'boolean', default: false } } });

runWithDatabase('media:tags', async () => {
  await AppDataSource.initialize();
  await fillMissingTags(AppDataSource, { dryRun: values['dry-run'] ?? false });
});
