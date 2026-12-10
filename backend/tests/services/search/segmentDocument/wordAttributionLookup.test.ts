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

  it('loads and caches the compact JMdict attribution snapshot from AppDataSource, and keeps it resident when idle', async () => {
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

    // Still resident after long idle periods (no 15-minute eviction): no reload, same snapshot
    vi.advanceTimersByTime(15 * 60 * 1000 + 1);
    const stillResident = await loadWordAttributionLookup();
    expect(stillResident).toBe(first);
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

  it('refreshes the snapshot in the background after 24 hours without dropping the current one, even if the reload fails', async () => {
    vi.useFakeTimers();
    vi.spyOn(AppDataSource, 'isInitialized', 'get').mockReturnValue(true);
    const word = [{ id: 1001, common: true, jlpt: 5, per_million: 500 }];
    const form = [{ word_id: 1001, text: '猫', kana: false, common: true, tags: [], active: true }];
    const sense = [{ word_id: 1001, pos: ['n'], misc: [] }];
    const lookup = [{ key: '猫', word_id: 1001 }];
    let releaseReload: () => void = () => undefined;
    const reloadGate = new Promise<void>((resolve) => {
      releaseReload = resolve;
    });
    const querySpy = vi.spyOn(AppDataSource, 'query');
    querySpy
      .mockResolvedValueOnce(word)
      .mockResolvedValueOnce(form)
      .mockResolvedValueOnce(sense)
      .mockResolvedValueOnce(lookup);
    const first = await loadWordAttributionLookup();

    vi.advanceTimersByTime(24 * 60 * 60 * 1000 + 1);
    // The reload is held open: callers still get the snapshot already loaded.
    querySpy.mockImplementation(async (sql: string) => {
      await reloadGate;
      if (sql.includes('FROM dict.form')) return form;
      if (sql.includes('FROM dict.sense')) return sense;
      if (sql.includes('FROM dict.lookup')) return lookup;
      return word;
    });
    expect(await loadWordAttributionLookup()).toBe(first);
    expect(querySpy).toHaveBeenCalledTimes(8);

    // It finishes: the next call sees the new snapshot.
    releaseReload();
    await vi.waitFor(async () => {
      expect(await loadWordAttributionLookup()).not.toBe(first);
    });

    // A failing reload a day later keeps the current snapshot.
    const current = await loadWordAttributionLookup();
    vi.advanceTimersByTime(24 * 60 * 60 * 1000 + 1);
    querySpy.mockRejectedValue(new Error('db down'));
    expect(await loadWordAttributionLookup()).toBe(current);
    await vi.waitFor(() => {
      expect(querySpy.mock.calls.length).toBeGreaterThanOrEqual(12);
    });
    await Promise.resolve();
    expect(await loadWordAttributionLookup()).toBe(current);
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
