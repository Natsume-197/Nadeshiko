import '@config/boot';
import { parseArgs } from 'node:util';
import { AppDataSource } from '@config/database';
import { logger } from '@config/log';
import { loadGrammarPoints } from '@app/services/grammar/loadPoints';
import { tagGrammar } from '@app/services/grammar/store';
import { runWithDatabase } from './lib/runWithDatabase';

/**
 * Tag the served sentences with the grammar points they use (task 57): runs each point's rule and replaces its rows
 * in `grammar.segment_match`. By default only the points whose rule changed since their last tagging.
 *
 *   node --import tsx bin/tagGrammar.ts [--all] [--points a,b]
 */
const { values } = parseArgs({
  options: { all: { type: 'boolean', default: false }, points: { type: 'string' } },
});

async function main(): Promise<void> {
  await AppDataSource.initialize();
  const startedAt = Date.now();
  const report = await tagGrammar(AppDataSource, loadGrammarPoints(), {
    all: values.all,
    slugs: values.points?.split(',').map((s) => s.trim()),
    onPage: (done) => {
      if (done % 100_000 === 0) logger.info({ sentences: done }, 'grammar: tagging');
    },
  });
  logger.info(
    {
      points: report.points.length,
      sentences: report.sentences,
      matches: report.matches,
      seconds: Math.round((Date.now() - startedAt) / 1000),
    },
    'grammar tagged',
  );
}

runWithDatabase('grammar-tag', main);
