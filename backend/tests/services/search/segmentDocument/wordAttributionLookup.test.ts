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

  interface FakeWord {
    id: number;
    kanji: string;
    kana: string;
  }

  /** Answers the snapshot's queries from `dict`, honouring the id range each one asks for. */
  function serveDictionary(dict: { version: string; words: FakeWord[] }) {
    return async (sql: string, params?: unknown): Promise<unknown[]> => {
      if (sql.includes('FROM dict.source')) return [{ version: dict.version }];
      const [after = 0, bound = 0] = (params ?? []) as number[];
      if (sql.includes('LIMIT $2')) {
        return dict.words
          .filter((w) => w.id > after)
          .slice(0, bound)
          .map((w) => ({ id: w.id, common: true, jlpt: 5, per_million: 500 }));
      }
      const slice = dict.words.filter((w) => w.id > after && w.id <= bound);
      if (sql.includes('FROM dict.form')) {
        return slice.flatMap((w) => [
          { word_id: w.id, text: w.kanji, kana: false, common: true, tags: [], active: true },
          { word_id: w.id, text: w.kana, kana: true, common: true, tags: [], active: true },
        ]);
      }
      if (sql.includes('FROM dict.sense')) return slice.map((w) => ({ word_id: w.id, pos: ['n'], misc: [] }));
      return slice.flatMap((w) => [
        { key: w.kanji, word_id: w.id },
        { key: w.kana, word_id: w.id },
      ]);
    };
  }

  const cat: FakeWord = { id: 1001, kanji: '猫', kana: 'ねこ' };
  const dog: FakeWord = { id: 1002, kanji: '犬', kana: 'いぬ' };
  const DAY_MS = 24 * 60 * 60 * 1000 + 1;
  /** The version, then one slice: words, forms, senses, lookup keys. */
  const LOAD_QUERIES = 5;

  it('loads and caches the compact JMdict attribution snapshot from AppDataSource, and keeps it resident when idle', async () => {
    vi.useFakeTimers();
    vi.spyOn(AppDataSource, 'isInitialized', 'get').mockReturnValue(true);
    const querySpy = vi
      .spyOn(AppDataSource, 'query')
      .mockImplementation(serveDictionary({ version: 'v1', words: [cat] }));

    const first = await loadWordAttributionLookup();
    expect(first.words.get(1001)?.formTexts).toEqual(['猫', 'ねこ']);
    expect(first.lookup.get('ねこ')).toBe(1001);
    expect(querySpy).toHaveBeenCalledTimes(LOAD_QUERIES);

    // Still resident after long idle periods (no 15-minute eviction): no reload, same snapshot
    vi.advanceTimersByTime(15 * 60 * 1000 + 1);
    expect(await loadWordAttributionLookup()).toBe(first);
    expect(querySpy).toHaveBeenCalledTimes(LOAD_QUERIES);

    // An empty dictionary, or a failing query with nothing loaded, gives the empty lookup.
    resetWordAttributionLookup();
    querySpy.mockImplementation(serveDictionary({ version: 'v1', words: [] }));
    expect(await loadWordAttributionLookup()).toBe(EMPTY_WORD_ATTRIBUTION_LOOKUP);
    resetWordAttributionLookup();
    querySpy.mockRejectedValueOnce(new Error('db down'));
    expect(await loadWordAttributionLookup()).toBe(EMPTY_WORD_ATTRIBUTION_LOOKUP);
  });

  it('reads the dictionary in slices, never all of its rows at once, and keeps every word', async () => {
    vi.spyOn(AppDataSource, 'isInitialized', 'get').mockReturnValue(true);
    const words = Array.from({ length: 10_001 }, (_, i) => ({ id: 1000 + i * 3, kanji: `漢${i}`, kana: 'おなじ' }));
    const serve = serveDictionary({ version: 'v1', words });
    let largest = 0;
    vi.spyOn(AppDataSource, 'query').mockImplementation(async (sql: string, params?: unknown) => {
      const rows = await serve(sql, params);
      largest = Math.max(largest, rows.length);
      return rows;
    });

    const lookup = await loadWordAttributionLookup();
    expect(lookup.words.size).toBe(words.length);
    expect(lookup.lookup.get('漢10000')).toBe(1000 + 10_000 * 3);
    // A key shared across slices collects the words of all of them, in id order.
    expect(lookup.lookup.get('おなじ')).toEqual(words.map((w) => w.id));
    expect(largest).toBeLessThanOrEqual(10_000);
  });

  it('checks the dictionary once a day and does not read it again when nothing changed', async () => {
    vi.useFakeTimers();
    vi.spyOn(AppDataSource, 'isInitialized', 'get').mockReturnValue(true);
    const querySpy = vi
      .spyOn(AppDataSource, 'query')
      .mockImplementation(serveDictionary({ version: 'v1', words: [cat] }));
    const first = await loadWordAttributionLookup();

    vi.advanceTimersByTime(DAY_MS);
    expect(await loadWordAttributionLookup()).toBe(first);
    await vi.advanceTimersByTimeAsync(1);
    expect(await loadWordAttributionLookup()).toBe(first);
    expect(querySpy).toHaveBeenCalledTimes(LOAD_QUERIES + 1);
  });

  it('refreshes a changed dictionary in the background without dropping the current snapshot, even if the reload fails', async () => {
    vi.useFakeTimers();
    vi.spyOn(AppDataSource, 'isInitialized', 'get').mockReturnValue(true);
    const dict = { version: 'v1', words: [cat] };
    const serve = serveDictionary(dict);
    const querySpy = vi.spyOn(AppDataSource, 'query').mockImplementation(serve);
    const first = await loadWordAttributionLookup();

    // The reload is held open: callers still get the snapshot already loaded.
    dict.version = 'v2';
    dict.words = [cat, dog];
    let releaseReload: () => void = () => undefined;
    const reloadGate = new Promise<void>((resolve) => {
      releaseReload = resolve;
    });
    querySpy.mockImplementation(async (sql: string, params?: unknown) => {
      await reloadGate;
      return serve(sql, params);
    });
    vi.advanceTimersByTime(DAY_MS);
    expect(await loadWordAttributionLookup()).toBe(first);

    // It finishes: the next call sees the new snapshot.
    releaseReload();
    await vi.waitFor(async () => {
      expect((await loadWordAttributionLookup()).words.has(1002)).toBe(true);
    });

    // A failing check a day later keeps the current snapshot.
    const current = await loadWordAttributionLookup();
    const calls = querySpy.mock.calls.length;
    vi.advanceTimersByTime(DAY_MS);
    querySpy.mockRejectedValue(new Error('db down'));
    expect(await loadWordAttributionLookup()).toBe(current);
    await vi.waitFor(() => expect(querySpy.mock.calls.length).toBeGreaterThan(calls));
    await vi.advanceTimersByTimeAsync(1);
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
