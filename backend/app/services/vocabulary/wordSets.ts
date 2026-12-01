import type { DataSource } from 'typeorm';
import { logger } from '@config/log';

export interface WordSetRule {
  jlptLevels?: number[];
  includePos?: string[];
  includeMisc?: string[];
  excludePos?: string[];
  /** Matches entries whose primary/active forms are katakana-only (e.g. loanwords). */
  katakanaOnly?: boolean;
  maxFrequencyRank?: number;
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

/**
 * Initial Beta Word Sets (task 56, inspired by Jiten).
 * Unlike Jiten, Particles and 300k Names sets are unnecessary because `wordAttribution.ts` already excludes them.
 */
export const INITIAL_WORD_SET_SEEDS: readonly WordSetSeed[] = [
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
    name: 'Starter 1.5k (Kaishi-equivalent)',
    description: 'The 1,500 most frequent content words in our corpus, matching starter decks like Kaishi 1.5k.',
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

let cachedSets: Map<number, WordSetRecord> | null = null;
let cachedAt = 0;
const WORD_SET_CACHE_TTL_MS = 10 * 60 * 1000;

export function resetWordSetCache(): void {
  cachedSets = null;
  cachedAt = 0;
}

/** Resolves a declarative `WordSetRule` against `dict.*` into a sorted array of active JMdict word ids. */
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
  if (exclusions.length === 0) return rows.map((r) => r.id);
  const excluded = new Set(exclusions);
  return rows.map((r) => r.id).filter((id) => !excluded.has(id));
}

/** Idempotently seeds or regenerates the initial Word Sets from `dict.*`. */
export async function ensureInitialWordSets(dataSource: DataSource): Promise<void> {
  for (const seed of INITIAL_WORD_SET_SEEDS) {
    const existing: Array<{ id: number; exclusions: number[] }> = await dataSource.query(
      `SELECT id, exclusions FROM "WordSet" WHERE slug = $1`,
      [seed.slug],
    );
    const exclusions = existing[0]?.exclusions ?? [];
    const wordIds = await resolveWordSetRule(dataSource, seed.rule, exclusions);

    if (existing.length === 0) {
      await dataSource.query(
        `INSERT INTO "WordSet" (slug, name, description, rule_json, word_ids, word_count, revision, regenerated_at)
         VALUES ($1, $2, $3, $4::jsonb, $5::int[], $6, 1, now())`,
        [seed.slug, seed.name, seed.description, JSON.stringify(seed.rule), wordIds, wordIds.length],
      );
    } else {
      await dataSource.query(
        `UPDATE "WordSet"
            SET word_ids = $2::int[],
                word_count = $3,
                revision = revision + 1,
                regenerated_at = now()
          WHERE slug = $1`,
        [seed.slug, wordIds, wordIds.length],
      );
    }
  }
  resetWordSetCache();
  logger.info({ count: INITIAL_WORD_SET_SEEDS.length }, 'Word sets ensured');
}

/** Shared in-memory cache of all Word Sets (`word_ids` loaded once for every user). */
export async function loadWordSetsMap(dataSource: DataSource): Promise<Map<number, WordSetRecord>> {
  if (cachedSets && Date.now() - cachedAt < WORD_SET_CACHE_TTL_MS) {
    return cachedSets;
  }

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

  cachedSets = map;
  cachedAt = Date.now();
  return map;
}
