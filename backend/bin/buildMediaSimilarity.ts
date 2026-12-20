import '@config/boot';
import { parseArgs } from 'node:util';
import { AppDataSource } from '@config/database';
import { rebuildMediaSimilarity } from '@app/services/media/similarity/rebuild';
import { runWithDatabase } from './lib/runWithDatabase';

/** Rebuild precomputed similar-media pairs (`app/services/media/similarity/`).
 * `data:sync` runs it after title stats and synopses; safe to rerun.
 *
 *   npm run media:similar [-- --dry-run] [-- --no-embeddings]
 */
const { values } = parseArgs({
  options: {
    'dry-run': { type: 'boolean', default: false },
    'no-embeddings': { type: 'boolean', default: false },
  },
});

runWithDatabase('media:similar', async () => {
  await AppDataSource.initialize();
  await rebuildMediaSimilarity(AppDataSource, {
    dryRun: values['dry-run'] ?? false,
    skipEmbeddings: values['no-embeddings'] ?? false,
  });
});
