import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DataSource } from 'typeorm';
import { STARTER_LIST } from '@brigadasos/nadeshiko-shared/studyApi';
import { vocabularyProfileCache } from '@app/services/vocabulary/profileCache';
import starter from '@app/services/vocabulary/starter1500.json';
import {
  ensureInitialWordSets,
  INITIAL_WORD_SET_SEEDS,
  loadCurrentWordSets,
  loadWordSetsMap,
  resetWordSetCache,
  resolveWordSetRule,
} from '@app/services/vocabulary/wordSets';

describe('vocabularyProfileCache', () => {
  afterEach(() => {
    vocabularyProfileCache.clear();
  });

  it('caches profiles by userId:revision, evicts older revisions for the same user, and supports eviction', () => {
    expect(vocabularyProfileCache.get(1, 1)).toBeUndefined();

    const first = vocabularyProfileCache.set(1, 1, [10, 20], [30]);
    expect(first.knownSet.has(10)).toBe(true);
    expect(first.ignoredSet.has(30)).toBe(true);
    expect(vocabularyProfileCache.get(1, 1)).toBe(first);

    // Setting a new revision evicts the old revision for that user
    const second = vocabularyProfileCache.set(1, 2, [10, 20, 40], []);
    expect(vocabularyProfileCache.get(1, 1)).toBeUndefined();
    expect(vocabularyProfileCache.get(1, 2)).toBe(second);

    vocabularyProfileCache.evictUser(1);
    expect(vocabularyProfileCache.get(1, 2)).toBeUndefined();
  });

  it('evicts the oldest entry when exceeding 1,000 profiles', () => {
    for (let userId = 1; userId <= 1001; userId++) {
      vocabularyProfileCache.set(userId, 1, [userId], []);
    }
    expect(vocabularyProfileCache.get(1, 1)).toBeUndefined();
    expect(vocabularyProfileCache.get(1001, 1)).toBeDefined();
  });
});

describe('wordSets service', () => {
  afterEach(() => {
    resetWordSetCache();
    vi.restoreAllMocks();
  });

  it('resolves all WordSetRule clauses and applies exclusions', async () => {
    const query = vi.fn().mockResolvedValue([{ id: 1 }, { id: 2 }, { id: 3 }]);
    const ds = { query } as unknown as DataSource;

    const ids = await resolveWordSetRule(
      ds,
      {
        jlptLevels: [5, 4],
        maxFrequencyRank: 2000,
        includePos: ['exp'],
        includeMisc: ['sl'],
        excludePos: ['prt'],
        katakanaOnly: true,
      },
      [2],
    );

    expect(ids).toEqual([1, 3]);
    expect(query).toHaveBeenCalledTimes(1);
    const [sql, params] = query.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain('dict.jlpt');
    expect(sql).toContain('dict.frequency');
    expect(sql).toContain('s.pos &&');
    expect(sql).toContain('s.misc &&');
    expect(sql).toContain('NOT EXISTS');
    expect(sql).toContain('^[ァ-ヶー・]+$');
    expect(params).toEqual([[5, 4], 2000, ['exp'], ['sl'], ['prt']]);
  });

  it('ensures initial word sets (inserting new and updating existing) and caches loadWordSetsMap', async () => {
    let seedIdx = 0;
    const query = vi.fn().mockImplementation(async (sql: string) => {
      if (sql.includes('SELECT id, exclusions FROM "WordSet"')) {
        seedIdx += 1;
        return seedIdx === 1 ? [{ id: 1, exclusions: [99] }] : [];
      }
      if (sql.includes('SELECT DISTINCT w.id')) {
        return [{ id: 10 }, { id: 99 }];
      }
      if (sql.includes('FROM "WordSet"') && sql.includes('ORDER BY id ASC')) {
        return [
          {
            id: 1,
            slug: 'jlpt-n5',
            name: 'JLPT N5',
            description: 'Core',
            rule_json: { jlptLevels: [5] },
            word_ids: [10],
            exclusions: [99],
            word_count: 1,
            revision: 2,
            regenerated_at: new Date('2026-01-01T00:00:00Z'),
          },
        ];
      }
      return [];
    });
    const ds = { query } as unknown as DataSource;

    await ensureInitialWordSets(ds);
    expect(seedIdx).toBe(INITIAL_WORD_SET_SEEDS.length);

    const firstMap = await loadWordSetsMap(ds);
    expect(firstMap.get(1)?.slug).toBe('jlpt-n5');
    expect(firstMap.get(1)?.wordIds).toEqual([10]);

    const callsBeforeCached = query.mock.calls.length;
    const secondMap = await loadWordSetsMap(ds);
    expect(secondMap).toBe(firstMap);
    expect(query.mock.calls.length).toBe(callsBeforeCached);
  });
});

describe('our own list of first words', () => {
  const ids = starter.words.map(([id]) => Number(id));
  const seed = INITIAL_WORD_SET_SEEDS.find(({ slug }) => slug === STARTER_LIST);

  /** A database with these sets, where the dictionary has every word of the list but `lacking`. */
  function database(sets: Array<{ slug: string; rule: object }>, lacking: number[] = []) {
    const rows = sets.map(({ slug, rule }, i) => ({
      id: i + 1,
      slug,
      name: slug,
      rule_json: rule,
      word_ids: [1],
      word_count: 1,
      revision: 1,
    }));
    const made: string[] = [];
    const query = vi.fn(async (sql: string, params: unknown[] = []) => {
      if (sql.includes('INSERT INTO "WordSet"')) {
        const [slug, name, , rule, word_ids, word_count] = params as [string, string, string, string, number[], number];
        made.push(slug);
        const old = rows.find((row) => row.slug === slug);
        const row = { slug, name, rule_json: JSON.parse(rule), word_ids, word_count };
        if (old) Object.assign(old, row, { revision: old.revision + 1 });
        else rows.push({ id: rows.length + 1, revision: 1, ...row });
        return [];
      }
      if (sql.includes('SELECT id, exclusions FROM "WordSet"')) return rows.filter(({ slug }) => slug === params[0]);
      if (sql.includes('FROM "WordSet"')) return structuredClone(rows);
      const wanted = params.find((param) => Array.isArray(param) && param.length === ids.length) as
        | number[]
        | undefined;
      return (wanted ?? [7])
        .filter((id) => !lacking.includes(id))
        .toSorted((a, b) => a - b)
        .map((id) => ({ id }));
    });
    return { ds: { query } as unknown as DataSource, made };
  }

  afterEach(() => resetWordSetCache());

  it('has 1,500 different words, each with how it is written and read', () => {
    expect(new Set(ids).size).toBe(1500);
    expect(ids).toHaveLength(1500);
    for (const [id, spelling, reading] of starter.words) {
      expect(id).toBeGreaterThan(1_000_000);
      expect(spelling).toMatch(/^\S+$/);
      expect(reading).toMatch(/^[ぁ-ゖァ-ヺー]+$/u);
    }
  });

  it('is ours, and no other list has the name of a deck that somebody else made', () => {
    const texts = INITIAL_WORD_SET_SEEDS.map(({ name, description }) => `${name} ${description}`);
    expect(texts.filter((text) => /kaishi/i.test(text))).toEqual([]);
  });

  it('keeps its order, without what the dictionary does not have', async () => {
    const { ds } = database([], [ids[1]!]);
    expect(await resolveWordSetRule(ds, seed!.rule)).toEqual([ids[0], ...ids.slice(2)]);
  });

  it('is added to a database that does not have it, and leaves its other lists as they are', async () => {
    const others = INITIAL_WORD_SET_SEEDS.filter(({ slug }) => slug !== STARTER_LIST);
    const { ds, made } = database(others);

    const sets = [...(await loadCurrentWordSets(ds)).values()];

    expect(made).toEqual([STARTER_LIST]);
    expect(sets.find(({ slug }) => slug === STARTER_LIST)?.wordIds).toEqual(ids);
    expect(sets.filter(({ slug }) => slug !== STARTER_LIST).map(({ revision }) => revision)).toEqual(
      others.map(() => 1),
    );
    await loadCurrentWordSets(ds);
    expect(made).toHaveLength(1);
  });

  it('is made again only after it changes', async () => {
    const { ds, made } = database([{ slug: STARTER_LIST, rule: { starter: 'before' } }]);

    const [set] = (await loadCurrentWordSets(ds, [STARTER_LIST])).values();

    expect(made).toEqual([STARTER_LIST]);
    expect(set).toMatchObject({ id: 1, revision: 2, wordIds: ids });
  });

  it('is not made for whoever asks for another one', async () => {
    const { ds, made } = database([]);
    await loadCurrentWordSets(ds, ['jlpt-n5']);
    expect(made).toEqual(['jlpt-n5']);
  });
});
