import '@config/boot';
import { parseArgs } from 'node:util';
import { AppDataSource } from '@config/database';
import { logger } from '@config/log';
import { loadGrammarPoints, loadGrammarUnits } from '@app/services/grammar/loadPoints';
import { importGrammar } from '@app/services/grammar/store';
import { runWithDatabase } from './lib/runWithDatabase';

/**
 * Load the grammar points and units from `app/services/grammar/points/` into `grammar.*` (task 57). Points no longer
 * in the files are deleted with their matches. Then run `grammar:tag` for the points whose rule changed.
 *
 *   node --import tsx bin/importGrammar.ts [--dry-run]
 */
const { values } = parseArgs({ options: { 'dry-run': { type: 'boolean', default: false } } });

async function main(): Promise<void> {
  const points = loadGrammarPoints();
  const units = loadGrammarUnits();
  await AppDataSource.initialize();
  const report = await importGrammar(AppDataSource, points, units, { dryRun: values['dry-run'] });
  logger.info({ ...report, dryRun: values['dry-run'] }, 'grammar imported');
}

runWithDatabase('grammar-import', main);
