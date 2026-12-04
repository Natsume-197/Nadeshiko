import '@config/boot';
import { writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { AppDataSource } from '@config/database';
import { logger } from '@config/log';
import type { SlimToken } from '@app/models/Segment';
import { loadGrammarPoints } from '@app/services/grammar/loadPoints';
import { matchRule } from '@app/services/grammar/matcher';
import { runWithDatabase } from './lib/runWithDatabase';

/**
 * Grammar pilot (task 57): run grammar rules over the served sentences, read-only, and write a review report:
 * sentences matched per point, a random sample of matches (span in 【】), a sample of likely misses, and for every
 * `find` expression of a lesson how many matched sentences it fits (a lesson needs at least one per row and block).
 *
 *   node --import tsx bin/grammarPilot.ts --out report.md [--points a,b] [--hint slug=regex]... [--sample 50] [--seed 57]
 */
const { values } = parseArgs({
  options: {
    out: { type: 'string' },
    points: { type: 'string' },
    hint: { type: 'string', multiple: true },
    sample: { type: 'string', default: '50' },
    seed: { type: 'string', default: '57' },
  },
});

/** Text a sentence of the point is likely to contain; sentences with it and no match are recall suspects. */
const MISS_HINTS: Record<string, RegExp> = {
  desu: /です/,
  'te-iru-progressive': /て(い|る|た)|でい|でる/,
  'te-iru-state': /て(い|る|た)|でい|でる/,
  tai: /たい|たく|たかっ/,
  'te-mo-ii': /[てで]もいい|[てで]も良い|[てで]もよ/,
  'kara-because': /から/,
  mashou: /ましょう/,
  'naide-kudasai': /ないで(くだ|下)さい/,
  'ta-koto-ga-aru': /[ただ]こと(が|は|も)?(あ|な)/,
  'yori-hou-ga': /のほうが|の方が|より/,
  tsumori: /つもり/,
};
for (const hint of values.hint ?? []) {
  const at = hint.indexOf('=');
  if (at > 0) MISS_HINTS[hint.slice(0, at)] = new RegExp(hint.slice(at + 1), 'u');
}

function makeRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

/** Reservoir sample of `size` items. */
class Reservoir<T> {
  readonly items: T[] = [];
  private seen = 0;
  constructor(
    private readonly size: number,
    private readonly random: () => number,
  ) {}
  add(item: T): void {
    this.seen++;
    if (this.items.length < this.size) this.items.push(item);
    else {
      const j = Math.floor(this.random() * this.seen);
      if (j < this.size) this.items[j] = item;
    }
  }
}

const mark = (text: string, b: number, e: number): string =>
  `${text.slice(0, b)}【${text.slice(b, e)}】${text.slice(e)}`.replace(/\s+/g, ' ');

/** Every `find` of a lesson, labelled by where it is used. */
function findsOf(point: ReturnType<typeof loadGrammarPoints>[number]): Array<{ label: string; re: RegExp }> {
  if (!point.text) return [];
  const text = point.text;
  return [
    ...text.structure.standard.flatMap((row, i) => (row.find ? [{ label: `standard[${i}]`, re: row.find }] : [])),
    ...text.structure.formal.flatMap((row, i) => (row.find ? [{ label: `formal[${i}]`, re: row.find }] : [])),
    ...text.usage.flatMap((block, i) => block.examples.map((re, j) => ({ label: `usage[${i}].examples[${j}]`, re }))),
  ].map(({ label, re }) => ({ label, re: new RegExp(re, 'u') }));
}

async function main(): Promise<void> {
  const only = values.points ? new Set(values.points.split(',').map((s) => s.trim())) : null;
  const points = loadGrammarPoints().filter((p) => !only || only.has(p.slug));
  if (only) {
    const missing = [...only].filter((slug) => !points.some((p) => p.slug === slug));
    if (missing.length > 0) throw new Error(`No such points: ${missing.join(', ')}`);
  }
  const sampleSize = Number(values.sample);
  const random = makeRandom(Number(values.seed));
  await AppDataSource.initialize();
  const stats = new Map(
    points.map((p) => [
      p.slug,
      {
        sentences: 0,
        matches: 0,
        samples: new Reservoir<string>(sampleSize, random),
        misses: new Reservoir<string>(15, random),
        missCount: 0,
        finds: findsOf(p).map((f) => ({ ...f, count: 0, samples: new Reservoir<string>(3, random) })),
      },
    ]),
  );
  let total = 0;
  let lastId = 0;
  const startedAt = Date.now();
  for (;;) {
    const rows: Array<{ id: number; public_id: string; content: string; tokens: SlimToken[] }> =
      await AppDataSource.query(
        `select id, public_id, content, tokens from "Segment"
          where status = 'ACTIVE' and tokens is not null and id > $1 order by id limit 5000`,
        [lastId],
      );
    if (rows.length === 0) break;
    for (const row of rows) {
      total++;
      for (const point of points) {
        const stat = stats.get(point.slug)!;
        const found = matchRule(row.tokens, point);
        if (found.length > 0) {
          stat.sentences++;
          stat.matches += found.length;
          const m = found[Math.floor(random() * found.length)] ?? found[0]!;
          stat.samples.add(`${row.public_id} · ${mark(row.content, m.b, m.e)}`);
          for (const find of stat.finds) {
            if (!find.re.test(row.content)) continue;
            find.count++;
            find.samples.add(`${row.public_id} · ${mark(row.content, m.b, m.e)}`);
          }
        } else if (MISS_HINTS[point.slug]?.test(row.content)) {
          stat.missCount++;
          stat.misses.add(`${row.public_id} · ${row.content.replace(/\s+/g, ' ')}`);
        }
      }
    }
    lastId = rows[rows.length - 1]?.id ?? lastId;
  }

  const lines = [
    `# Grammar pilot`,
    '',
    `${total} ACTIVE sentences, ${points.length} points, ${Math.round((Date.now() - startedAt) / 1000)} s.`,
    '',
    '| Point | Sentences | Matches | Hint, no match |',
    '|---|---|---|---|',
    ...points.map((p) => {
      const s = stats.get(p.slug)!;
      return `| ${p.slug} (${p.pattern}) | ${s.sentences} | ${s.matches} | ${s.missCount} |`;
    }),
  ];
  for (const p of points) {
    const s = stats.get(p.slug)!;
    lines.push('', `## ${p.slug} · ${p.pattern}`, '', `### Sample of matches (${s.samples.items.length})`, '');
    for (const [i, x] of s.samples.items.entries()) lines.push(`${i + 1}. ${x}`);
    if (s.finds.length > 0) {
      lines.push('', '### Lesson `find` coverage (matched sentences each expression fits)', '');
      for (const f of s.finds) {
        lines.push(`- ${f.label} \`${f.re.source}\`: ${f.count}${f.count === 0 ? ' ← NO EXAMPLE' : ''}`);
        for (const x of f.samples.items) lines.push(`  - ${x}`);
      }
    }
    lines.push('', `### Hint without a match (${s.misses.items.length} of ${s.missCount})`, '');
    for (const [i, x] of s.misses.items.entries()) lines.push(`${i + 1}. ${x}`);
  }
  const report = `${lines.join('\n')}\n`;
  if (values.out) writeFileSync(values.out, report);
  else process.stdout.write(report);
  logger.info({ total, points: points.length }, 'grammar pilot done');
}

runWithDatabase('grammar-pilot', main);
