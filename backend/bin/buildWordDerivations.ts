import '@config/boot';
import { parseArgs } from 'node:util';
import { AppDataSource } from '@config/database';
import { buildWordDerivations } from '@app/services/dictionary/derivations';
import { runWithDatabase } from './lib/runWithDatabase';

/**
 * Rebuild `dict.word_derivation`, the derivation families i+N reads (お約束 from 約束, 見れる from 見る). The JMdict
 * refresh does it on its own; this is for the first fill and by hand.
 *
 *   npm run dictionary:derivations [-- --dry-run]
 */
const { values } = parseArgs({ options: { 'dry-run': { type: 'boolean', default: false } } });

async function main(): Promise<void> {
  await AppDataSource.initialize();
  await buildWordDerivations(AppDataSource, { dryRun: values['dry-run'] });
}

runWithDatabase('word-derivations', main);
