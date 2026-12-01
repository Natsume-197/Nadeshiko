import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DataSource } from 'typeorm';
import { vocabularyProfileCache } from '@app/services/vocabulary/profileCache';
import {
  ensureInitialWordSets,
  INITIAL_WORD_SET_SEEDS,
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
