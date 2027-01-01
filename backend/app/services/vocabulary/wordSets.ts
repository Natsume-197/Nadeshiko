import { createHash } from 'node:crypto';
import type { DataSource } from 'typeorm';
import { logger } from '@config/log';
import { Cache, createCacheNamespace } from '@lib/cache';
import starterList from './starter1500.json';

export interface WordSetRule {
  jlptLevels?: number[];
  includePos?: string[];
  includeMisc?: string[];
  excludePos?: string[];
  /** Matches entries whose primary/active forms are katakana-only (e.g. loanwords). */
  katakanaOnly?: boolean;
  maxFrequencyRank?: number;
  /** The version of our own list of first words, whose words come in the order to learn them (`starter1500.json`). A set
   * made from another version is out of date. */
  starter?: string;
}

export interface WordSetRecord {
  id: number;
  slug: string;
  name: string;
  description: string | null;
  ruleJson: WordSetRule | null;
  wordIds: number[];
  exclusions: number[];
  wordCount: number;
  revision: number;
  regeneratedAt: Date | null;
}

export interface WordSetSeed {
  slug: string;
  name: string;
  description: string;
  rule: WordSetRule;
}

/** Our own first 1,500 words, in the order to learn them. */
const STARTER_WORDS: readonly number[] = starterList.words.map(([id]) => Number(id));

/**
 * Initial Beta Word Sets (task 56, inspired by Jiten).
 * Unlike Jiten, Particles and 300k Names sets are unnecessary because `wordAttribution.ts` already excludes them.
 */
export const INITIAL_WORD_SET_SEEDS: readonly WordSetSeed[] = [
  {
    slug: 'starter-1500',
    name: 'First 1,500 words',
    description: 'What to learn first, in order: the words our scenes say most, with greetings and numbers.',
    rule: { starter: createHash('sha256').update(STARTER_WORDS.join()).digest('hex').slice(0, 12) },
  },
  {
    slug: 'jlpt-n5',
    name: 'JLPT N5',
    description: 'Core beginner vocabulary from JLPT N5.',
    rule: { jlptLevels: [5] },
  },
  {
    slug: 'jlpt-n4',
    name: 'JLPT N4',
    description: 'Elementary vocabulary from JLPT N4.',
    rule: { jlptLevels: [4] },
  },
  {
    slug: 'jlpt-n3',
    name: 'JLPT N3',
    description: 'Intermediate vocabulary from JLPT N3.',
    rule: { jlptLevels: [3] },
  },
  {
    slug: 'jlpt-n2',
    name: 'JLPT N2',
    description: 'Upper-intermediate vocabulary from JLPT N2.',
    rule: { jlptLevels: [2] },
  },
  {
    slug: 'jlpt-n1',
    name: 'JLPT N1',
    description: 'Advanced vocabulary from JLPT N1.',
    rule: { jlptLevels: [1] },
  },
  {
    slug: 'kaishi-1500',
    name: 'Core 1.5k',
    description: 'The 1,500 most frequent words in Nadeshiko.',
    rule: { maxFrequencyRank: 1500 },
  },
  {
    slug: 'core-2000',
    name: 'Core 2k',
    description: 'The 2,000 most frequent words in Nadeshiko (Core 2k baseline).',
    rule: { maxFrequencyRank: 2000 },
  },
  {
    slug: 'core-6000',
    name: 'Core 6k',
    description: 'The 6,000 most frequent words in Nadeshiko (Core 6k baseline).',
    rule: { maxFrequencyRank: 6000 },
  },
  {
    slug: 'expressions',
    name: 'Common Expressions & Connectors',
    description: 'Everyday expressions, pronouns and conjunctions you pick up naturally without making cards.',
    rule: { includePos: ['exp', 'conj', 'pn'], maxFrequencyRank: 5000 },
  },
  {
    slug: 'english-loanwords',
    name: 'Katakana Loanwords',
    description:
      'Katakana-only loanwords (gairaigo) — handy to mark known or ignore if you recognize them from English.',
    rule: { katakanaOnly: true },
  },
  {
    slug: 'onomatopoeia',
    name: 'Onomatopoeia',
    description: 'Onomatopoeic and mimetic words (擬音語 / 擬態語).',
    rule: { includeMisc: ['on-mim'] },
  },
  {
    slug: 'counters',
    name: 'Counters',
    description: 'Japanese counter words (助数詞).',
    rule: { includePos: ['ctr'] },
  },
  {
    slug: 'slang',
    name: 'Slang & Colloquial',
    description: 'Casual, colloquial, and internet slang terms common in anime and YouTube.',
    rule: { includeMisc: ['sl', 'col', 'net-sl', 'm-sl', 'chn'] },
  },
  {
    slug: 'archaic',
    name: 'Archaic & Historical',
    description: 'Archaic, obsolete, and historical terms — useful to ignore in fantasy or period shows.',
    rule: { includeMisc: ['arch', 'obs', 'obsc', 'dated', 'hist'] },
  },
];

const WORD_SETS = createCacheNamespace('wordSets', 1);
const WORD_SET_CACHE_TTL_MS = 10 * 60 * 1000;

export function resetWordSetCache(): void {
  Cache.invalidate(WORD_SETS);
}

/** Resolves a declarative `WordSetRule` against `dict.*` into active JMdict word ids: sorted, or in the order of our own
 * list. */
export async function resolveWordSetRule(
  dataSource: DataSource,
  rule: WordSetRule,
  exclusions: readonly number[] = [],
): Promise<number[]> {
  const where: string[] = [`w.source = 'jmdict'`, `w.active = true`];
  const params: unknown[] = [];
  const joins: string[] = [];

  if (rule.jlptLevels?.length) {
    params.push(rule.jlptLevels);
    joins.push(`JOIN dict.jlpt j ON j.word_id = w.id`);
    where.push(`j.level = ANY($${params.length}::smallint[])`);
  }

  if (rule.maxFrequencyRank !== undefined) {
    params.push(rule.maxFrequencyRank);
    joins.push(`JOIN dict.frequency f ON f.word_id = w.id`);
    where.push(`f.rank <= $${params.length}::int`);
  }

  if (rule.starter) {
    params.push(STARTER_WORDS);
    where.push(`w.id = ANY($${params.length}::int[])`);
  }

  if (rule.includePos?.length || rule.includeMisc?.length) {
    const conds: string[] = [];
    if (rule.includePos?.length) {
      params.push(rule.includePos);
      conds.push(`s.pos && $${params.length}::text[]`);
    }
    if (rule.includeMisc?.length) {
      params.push(rule.includeMisc);
      conds.push(`s.misc && $${params.length}::text[]`);
    }
    where.push(
      `EXISTS (SELECT 1 FROM dict.sense s WHERE s.word_id = w.id AND s.lang = 'eng' AND (${conds.join(' OR ')}))`,
    );
  }

  if (rule.excludePos?.length) {
    params.push(rule.excludePos);
    where.push(
      `NOT EXISTS (SELECT 1 FROM dict.sense s WHERE s.word_id = w.id AND s.lang = 'eng' AND s.pos && $${params.length}::text[])`,
    );
  }

  if (rule.katakanaOnly) {
    where.push(
      `NOT EXISTS (SELECT 1 FROM dict.form fm WHERE fm.word_id = w.id AND fm.active = true AND fm.kana = false)`,
    );
    where.push(
      `EXISTS (SELECT 1 FROM dict.form fm WHERE fm.word_id = w.id AND fm.active = true AND fm.kana = true AND fm.text ~ '^[ァ-ヶー・]+$')`,
    );
  }

  const sql = `
    SELECT DISTINCT w.id
      FROM dict.word w
      ${joins.join('\n      ')}
     WHERE ${where.join(' AND ')}
     ORDER BY w.id ASC
  `;

  const rows: Array<{ id: number }> = await dataSource.query(sql, params);
  const excluded = new Set(exclusions);
  const ids = rows.map((r) => r.id).filter((id) => !excluded.has(id));
  if (!rule.starter) return ids;
  const found = new Set(ids);
  return STARTER_WORDS.filter((id) => found.has(id));
}

/** Idempotently seeds or regenerates Word Sets from `dict.*`: all the initial ones, or some of them. */
export async function ensureInitialWordSets(
  dataSource: DataSource,
  seeds: readonly WordSetSeed[] = INITIAL_WORD_SET_SEEDS,
): Promise<void> {
  for (const seed of seeds) {
    const [existing]: Array<{ id: number; exclusions: number[] }> = await dataSource.query(
      `SELECT id, exclusions FROM "WordSet" WHERE slug = $1`,
      [seed.slug],
    );
    const wordIds = await resolveWordSetRule(dataSource, seed.rule, existing?.exclusions);

    // Two readers can be the first to ask for a new set.
    await dataSource.query(
      `INSERT INTO "WordSet" (slug, name, description, rule_json, word_ids, word_count, revision, regenerated_at)
       VALUES ($1, $2, $3, $4::jsonb, $5::int[], $6, 1, now())
       ON CONFLICT (slug) DO UPDATE
          SET rule_json = EXCLUDED.rule_json, word_ids = EXCLUDED.word_ids, word_count = EXCLUDED.word_count,
              revision = "WordSet".revision + 1, regenerated_at = now()`,
      [seed.slug, seed.name, seed.description, JSON.stringify(seed.rule), wordIds, wordIds.length],
    );
  }
  resetWordSetCache();
  logger.info({ sets: seeds.map(({ slug }) => slug) }, 'Word sets ensured');
}

/** Shared in-memory cache of all Word Sets (`word_ids` loaded once for every user). */
export function loadWordSetsMap(dataSource: DataSource): Promise<Map<number, WordSetRecord>> {
  return Cache.getOrCompute(WORD_SETS, 'all', WORD_SET_CACHE_TTL_MS, () => readWordSets(dataSource));
}

async function readWordSets(dataSource: DataSource): Promise<Map<number, WordSetRecord>> {
  const rows: Array<{
    id: number;
    slug: string;
    name: string;
    description: string | null;
    rule_json: WordSetRule | null;
    word_ids: number[];
    exclusions: number[];
    word_count: number;
    revision: number;
    regenerated_at: Date | null;
  }> = await dataSource.query(
    `SELECT id, slug, name, description, rule_json, word_ids, exclusions, word_count, revision, regenerated_at
       FROM "WordSet"
      ORDER BY id ASC`,
  );

  const map = new Map<number, WordSetRecord>();
  for (const r of rows) {
    map.set(r.id, {
      id: r.id,
      slug: r.slug,
      name: r.name,
      description: r.description,
      ruleJson: r.rule_json,
      wordIds: r.word_ids ?? [],
      exclusions: r.exclusions ?? [],
      wordCount: r.word_count,
      revision: r.revision,
      regeneratedAt: r.regenerated_at,
    });
  }

  return map;
}

/** The word sets, once this has made the ones that a database from before does not have: a new set, or our own list after
 * it changed. The rest stay as they are, because decks learn from them. With `slugs`, only those are looked at. */
export async function loadCurrentWordSets(
  dataSource: DataSource,
  slugs?: readonly string[],
): Promise<Map<number, WordSetRecord>> {
  const sets = await loadWordSetsMap(dataSource);
  const bySlug = new Map([...sets.values()].map((set) => [set.slug, set]));
  const missing = INITIAL_WORD_SET_SEEDS.filter(({ slug, rule }) => {
    const set = bySlug.get(slug);
    return (!slugs || slugs.includes(slug)) && (!set || set.ruleJson?.starter !== rule.starter);
  });
  if (missing.length === 0) return sets;
  await ensureInitialWordSets(dataSource, missing);
  return loadWordSetsMap(dataSource);
}
