import '@config/boot';
import { parseArgs } from 'node:util';
import { AppDataSource } from '@config/database';
import { buildGlossTerms } from '@app/services/dictionary/glossTerms';
import { runWithDatabase } from './lib/runWithDatabase';

/**
 * Rebuild `dict.gloss_term`, the English → Japanese lookup (task 62). The JMdict refresh and the frequency job do it
 * on their own; this is for the first fill and by hand.
 *
 *   npm run dictionary:gloss-terms [-- --dry-run]
 */
const { values } = parseArgs({ options: { 'dry-run': { type: 'boolean', default: false } } });

async function main(): Promise<void> {
  await AppDataSource.initialize();
  await buildGlossTerms(AppDataSource, { dryRun: values['dry-run'] });
}

runWithDatabase('gloss-terms', main);
