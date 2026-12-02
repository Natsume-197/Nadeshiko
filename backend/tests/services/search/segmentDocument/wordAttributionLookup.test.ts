import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppDataSource } from '@config/database';
import {
  EMPTY_WORD_ATTRIBUTION_LOOKUP,
  tokenAttributionCacheKey,
  type AttributableToken,
} from '@app/services/search/segmentDocument/wordAttribution';
import {
  attributeTokensOnDemand,
  loadWordAttributionLookup,
  resetWordAttributionLookup,
} from '@app/services/search/segmentDocument/wordAttributionLookup';

describe('wordAttributionLookup', () => {
  afterEach(() => {
    resetWordAttributionLookup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('returns EMPTY_WORD_ATTRIBUTION_LOOKUP when AppDataSource is not initialized', async () => {
    vi.spyOn(AppDataSource, 'isInitialized', 'get').mockReturnValue(false);
    const lookup = await loadWordAttributionLookup();
    expect(lookup).toBe(EMPTY_WORD_ATTRIBUTION_LOOKUP);
  });

  it('loads, caches, and idle-evicts compact JMdict attribution snapshot from AppDataSource', async () => {
    vi.useFakeTimers();
    vi.spyOn(AppDataSource, 'isInitialized', 'get').mockReturnValue(true);
    const querySpy = vi
      .spyOn(AppDataSource, 'query')
      .mockResolvedValueOnce([{ id: 1001, common: true, jlpt: 5, per_million: 500 }])
      .mockResolvedValueOnce([
        { word_id: 1001, text: '猫', kana: false, common: true, tags: [], active: true },
        { word_id: 1001, text: 'ねこ', kana: true, common: true, tags: [], active: true },
      ])
      .mockResolvedValueOnce([{ word_id: 1001, pos: ['n'], misc: [] }])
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

    // After 15 minutes of inactivity, the full snapshot is evicted to free heap
    vi.advanceTimersByTime(15 * 60 * 1000 + 1);
    querySpy
      .mockResolvedValueOnce([{ id: 1001, common: true, jlpt: 5, per_million: 500 }])
      .mockResolvedValueOnce([{ word_id: 1001, text: '猫', kana: false, common: true, tags: [], active: true }])
      .mockResolvedValueOnce([{ word_id: 1001, pos: ['n'], misc: [] }])
      .mockResolvedValueOnce([{ key: '猫', word_id: 1001 }]);
    const reloaded = await loadWordAttributionLookup();
    expect(reloaded).not.toBe(first);
    expect(querySpy).toHaveBeenCalledTimes(8);

    // Empty dict.word returns EMPTY_WORD_ATTRIBUTION_LOOKUP
    resetWordAttributionLookup();
    querySpy.mockResolvedValueOnce([]).mockResolvedValueOnce([]).mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    expect(await loadWordAttributionLookup()).toBe(EMPTY_WORD_ATTRIBUTION_LOOKUP);

    // Query error returns EMPTY_WORD_ATTRIBUTION_LOOKUP when no cache exists
    resetWordAttributionLookup();
    querySpy.mockRejectedValueOnce(new Error('db down'));
    expect(await loadWordAttributionLookup()).toBe(EMPTY_WORD_ATTRIBUTION_LOOKUP);
  });

  it('attributes Smart Search tokens on demand with bounded LRU caching and zero full-dictionary load', async () => {
    vi.spyOn(AppDataSource, 'isInitialized', 'get').mockReturnValue(true);
    const querySpy = vi
      .spyOn(AppDataSource, 'query')
      .mockResolvedValueOnce([{ key: '猫', word_id: 1001 }])
      .mockResolvedValueOnce([{ id: 1001, common: true, jlpt: 5, per_million: 500 }])
      .mockResolvedValueOnce([
        { word_id: 1001, text: '猫', kana: false, common: true, tags: [], active: true },
        { word_id: 1001, text: 'ねこ', kana: true, common: true, tags: [], active: true },
      ])
      .mockResolvedValueOnce([{ word_id: 1001, pos: ['n'], misc: [] }]);

    const catToken: AttributableToken = { s: '猫', d: '猫', r: 'ネコ', p: '名詞', pt: 'noun' };
    const particleToken: AttributableToken = { s: 'は', d: 'は', r: 'ハ', p: '助詞', kind: 'function', pt: 'prt' };

    const first = await attributeTokensOnDemand([catToken, particleToken]);
    expect(first.get(tokenAttributionCacheKey(catToken))).toBe(1001);
    expect(first.has(tokenAttributionCacheKey(particleToken))).toBe(false);
    expect(querySpy).toHaveBeenCalledTimes(4);

    // Second call with same token hits the in-memory LRU with zero DB queries
    const second = await attributeTokensOnDemand([catToken]);
    expect(second.get(tokenAttributionCacheKey(catToken))).toBe(1001);
    expect(querySpy).toHaveBeenCalledTimes(4);

    // DB error degrades gracefully without throwing
    resetWordAttributionLookup();
    querySpy.mockRejectedValueOnce(new Error('db down'));
    const fallback = await attributeTokensOnDemand([catToken]);
    expect(fallback.size).toBe(0);
  });
});
