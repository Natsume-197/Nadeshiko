import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DataSource } from 'typeorm';
import { vocabularyProfileCache } from '@app/services/vocabulary/profileCache';
import { resetWordSetCache } from '@app/services/vocabulary/wordSets';
import {
  deleteSourceVocabulary,
  getCachedUserVocabulary,
  loadUserDetailedVocabulary,
  loadUserEffectiveVocabulary,
  recomputeUserVocabulary,
  replaceSourceVocabulary,
  setFrequencyBootstrap,
  setManualMark,
  setManualMarksBulk,
  setWordSetSubscription,
} from '@app/services/vocabulary/repository';

describe('vocabulary/repository', () => {
  afterEach(() => {
    vocabularyProfileCache.clear();
    resetWordSetCache();
    vi.restoreAllMocks();
  });

  it('loads and caches user vocabulary via getCachedUserVocabulary (empty and populated)', async () => {
    const query = vi
      .fn()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ known_ids: [1, 2], ignored_ids: [3], revision: 5 }]);
    const ds = { query } as unknown as DataSource;

    const empty = await getCachedUserVocabulary(ds, 10, 0);
    expect(empty.knownIds).toEqual([]);
    // Second call hits cache
    expect(await getCachedUserVocabulary(ds, 10, 0)).toBe(empty);
    expect(query).toHaveBeenCalledTimes(1);

    const populated = await getCachedUserVocabulary(ds, 11, 5);
    expect(populated.knownIds).toEqual([1, 2]);
    expect(populated.ignoredIds).toEqual([3]);
    expect(populated.revision).toBe(5);
  });

  it('recomputes vocabulary from all sources, handles CAS retry, and updates via mutation helpers', async () => {
    let casAttempts = 0;
    const query = vi.fn().mockImplementation(async (sql: string) => {
      if (sql.includes('FROM "WordSet"')) {
        return [
          {
            id: 1,
            slug: 'jlpt-n5',
            name: 'JLPT N5',
            description: null,
            rule_json: null,
            word_ids: [100, 101],
            exclusions: [],
            word_count: 2,
            revision: 1,
            regenerated_at: null,
          },
        ];
      }
      if (sql.includes('SELECT vocabulary_revision, frequency_bootstrap_rank, derivation_groups FROM "User"')) {
        return [{ vocabulary_revision: 3, frequency_bootstrap_rank: 500 }];
      }
      if (sql.includes('FROM "UserVocabularyMark"')) {
        return [{ word_id: 200, state: 1, updated_ms: '1700000000000', updated_at: new Date(1_700_000_000_000) }];
      }
      if (sql.includes('FROM "UserVocabularySource"')) {
        return [{ source: 'anki', word_ids: [300], states: [1], observed_at: ['1700000000000'] }];
      }
      if (sql.includes('FROM "UserWordSet"')) {
        return [
          { set_id: 1, state: 1 },
          { set_id: 999, state: 1 },
        ];
      }
      if (sql.includes('FROM dict.frequency f')) {
        return [{ word_id: 400 }];
      }
      if (sql.includes('UPDATE "User"') && sql.includes('RETURNING vocabulary_revision')) {
        casAttempts += 1;
        return casAttempts === 1 ? [] : [{ vocabulary_revision: 4 }];
      }
      return [];
    });
    const ds = {
      query,
      transaction: (change: (db: { query: typeof query }) => Promise<unknown>) => change({ query }),
    } as unknown as DataSource;

    const merged = await recomputeUserVocabulary(ds, 7);
    expect(casAttempts).toBe(2);
    expect(merged.revision).toBe(4);
    expect(merged.knownIds).toEqual([100, 101, 200, 300, 400]);

    // Mutation helpers
    await setManualMark(ds, 7, 200, 1);
    await setManualMark(ds, 7, 200, null);
    await setManualMarksBulk(ds, 7, [], 1);
    await setManualMarksBulk(ds, 7, [200, 201], 1);
    await setManualMarksBulk(ds, 7, [200, 201], null);
    await setWordSetSubscription(ds, 7, 1, 1);
    await setWordSetSubscription(ds, 7, 1, null);
    await setFrequencyBootstrap(ds, 7, 1500);
    await setFrequencyBootstrap(ds, 7, null);
    await replaceSourceVocabulary(ds, 7, 'anki', [300], [1], [1700000000000], [4]);
    await deleteSourceVocabulary(ds, 7, 'frequency');
    await deleteSourceVocabulary(ds, 7, 'manual');
    await deleteSourceVocabulary(ds, 7, 'anki');
    await deleteSourceVocabulary(ds, 7, 'jpdb');

    // Read helpers (effective + detailed)
    const effective = await loadUserEffectiveVocabulary(ds, 7);
    expect(effective.get(200)?.source).toBe('manual');
    const detailed = await loadUserDetailedVocabulary(ds, 7);
    expect(detailed.get(300)?.contributors.some((c) => c.source === 'anki')).toBe(true);
  });

  it('throws when user is missing or CAS retries are exhausted', async () => {
    const missingDs = {
      query: vi.fn().mockImplementation(async (sql: string) => {
        if (sql.includes('FROM "WordSet"')) return [];
        return [];
      }),
    } as unknown as DataSource;
    await expect(recomputeUserVocabulary(missingDs, 999)).rejects.toThrow(/User 999 not found/);

    const raceDs = {
      query: vi.fn().mockImplementation(async (sql: string) => {
        if (sql.includes('SELECT vocabulary_revision, frequency_bootstrap_rank')) {
          return [{ vocabulary_revision: 1, frequency_bootstrap_rank: null }];
        }
        return [];
      }),
    } as unknown as DataSource;
    await expect(recomputeUserVocabulary(raceDs, 8)).rejects.toThrow(/concurrent retries/);
  });
});
