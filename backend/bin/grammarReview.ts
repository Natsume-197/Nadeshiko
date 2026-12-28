import '@config/boot';
import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { AppDataSource } from '@config/database';
import type { SlimToken } from '@app/models/Segment';
import { loadGrammarPoints } from '@app/services/grammar/loadPoints';
import { compileGrammarRules } from '@app/services/grammar/matcher';
import { describeShare, reviewSheet, scoreReview } from '@app/services/grammar/sentenceReview';
import { runWithDatabase } from './lib/runWithDatabase';

/**
 * How often a sentence's grammar panel is wrong, on served sentences picked at random. Read-only: it runs this
 * checkout's rules over the stored tokens, so it needs neither `grammar:import` nor `grammar:tag`.
 *
 *   npm run grammar:review -w backend -- --out review.tsv [--sample 300] [--seed 1]
 *   npm run grammar:review -w backend -- --score review.tsv
 *
 * The sheet opens in any spreadsheet. Fill `right` with y or n (is this point, with this meaning, what the marked
 * text is doing in this sentence?), save it as tab-separated text and pass it to `--score`.
 */
const { values } = parseArgs({
  options: {
    out: { type: 'string' },
    score: { type: 'string' },
    sample: { type: 'string', default: '300' },
    seed: { type: 'string', default: '1' },
  },
});

function score(file: string): void {
  const result = scoreReview(readFileSync(file, 'utf8'));
  const lines = [
    `Lines shown first: ${describeShare(result.first)}`,
    `Basics: ${describeShare(result.basic)}`,
    `Sentences with nothing wrong shown first: ${describeShare(result.sentences)}`,
    '',
    'Points with something wrong:',
    ...result.points.map((point) => `  ${point.slug}: ${point.graded - point.right} wrong of ${point.graded}`),
  ];
  process.stdout.write(`${lines.join('\n')}\n`);
}

async function main(): Promise<void> {
  if (values.score) return score(values.score);
  if (!values.out) throw new Error('Pass --out <file.tsv> to write a sheet, or --score <file.tsv> to read one');
  const size = Number(values.sample);
  if (!Number.isInteger(size) || size < 1) throw new Error('--sample must be a positive whole number');

  const points = loadGrammarPoints();
  const matcher = compileGrammarRules(points);
  await AppDataSource.initialize();
  const rows: { public_id: string; content: string; content_english: string | null; tokens: SlimToken[] }[] =
    await AppDataSource.transaction('READ COMMITTED', async (manager) => {
      await manager.query('set transaction read only');
      return manager.query(
        `select public_id, content, content_english, tokens from "Segment"
          where id in (select id from "Segment" where status = 'ACTIVE' and tokens is not null
                        order by md5(id::text || $1) limit $2)`,
        [`:${values.seed}`, size],
      );
    });
  const sentences = rows.map((row) => ({
    publicId: row.public_id,
    text: row.content,
    translation: row.content_english ?? '',
    matches: matcher.match(row.tokens).sort((a, b) => a.b - b.b || a.e - b.e),
  }));
  writeFileSync(values.out, reviewSheet(sentences, points));
  process.stdout.write(`${rows.length} sentences written to ${values.out}\n`);
}

runWithDatabase('grammar-review', main);
