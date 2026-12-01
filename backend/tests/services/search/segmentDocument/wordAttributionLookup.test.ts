import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppDataSource } from '@config/database';
import { EMPTY_WORD_ATTRIBUTION_LOOKUP } from '@app/services/search/segmentDocument/wordAttribution';
import {
  loadWordAttributionLookup,
  resetWordAttributionLookup,
} from '@app/services/search/segmentDocument/wordAttributionLookup';

describe('wordAttributionLookup', () => {
  afterEach(() => {
    resetWordAttributionLookup();
    vi.restoreAllMocks();
  });

  it('returns EMPTY_WORD_ATTRIBUTION_LOOKUP when AppDataSource is not initialized', async () => {
    vi.spyOn(AppDataSource, 'isInitialized', 'get').mockReturnValue(false);
    const lookup = await loadWordAttributionLookup();
    expect(lookup).toBe(EMPTY_WORD_ATTRIBUTION_LOOKUP);
  });

  it('loads and caches JMdict attribution lookup from AppDataSource and falls back cleanly on error', async () => {
    vi.spyOn(AppDataSource, 'isInitialized', 'get').mockReturnValue(true);
    const querySpy = vi
      .spyOn(AppDataSource, 'query')
      .mockResolvedValueOnce([
        { id: 1001, source: 'jmdict', common: true, active: true, jlpt: 5, rank: 10, per_million: 500 },
      ])
      .mockResolvedValueOnce([
        { word_id: 1001, idx: 0, text: '猫', kana: false, common: true, tags: [], applies_to_kanji: [], active: true },
        { word_id: 1001, idx: 1, text: 'ねこ', kana: true, common: true, tags: [], applies_to_kanji: [], active: true },
      ])
      .mockResolvedValueOnce([{ word_id: 1001, idx: 0, pos: ['n'], misc: [] }])
      .mockResolvedValueOnce([
        { key: '猫', word_id: 1001 },
        { key: 'ねこ', word_id: 1001 },
      ]);

    const first = await loadWordAttributionLookup();
    expect(first).not.toBe(EMPTY_WORD_ATTRIBUTION_LOOKUP);
    expect(querySpy).toHaveBeenCalledTimes(4);

    // Cached second call does not query again
    const second = await loadWordAttributionLookup();
    expect(second).toBe(first);
    expect(querySpy).toHaveBeenCalledTimes(4);

    // Empty dict.word returns EMPTY_WORD_ATTRIBUTION_LOOKUP
    resetWordAttributionLookup();
    querySpy.mockResolvedValueOnce([]).mockResolvedValueOnce([]).mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    expect(await loadWordAttributionLookup()).toBe(EMPTY_WORD_ATTRIBUTION_LOOKUP);

    // Query error returns EMPTY_WORD_ATTRIBUTION_LOOKUP when no cache exists
    resetWordAttributionLookup();
    querySpy.mockRejectedValueOnce(new Error('db down'));
    expect(await loadWordAttributionLookup()).toBe(EMPTY_WORD_ATTRIBUTION_LOOKUP);
  });
});
