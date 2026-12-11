import { describe, expect, it, vi } from 'vitest';
import { formatEta, runPipelined, SentenceParseCache } from '@app/services/parser/reparsePipeline';

describe('SentenceParseCache', () => {
  it('deduplicates repeated strings within a batch and caches short lines across batches', async () => {
    const cache = new SentenceParseCache<string>({ maxEntries: 100, maxChars: 10 });
    const parseFn = vi.fn(async (misses: string[]) => misses.map((s) => `parsed:${s}`));

    const first = await cache.resolveBatch(
      ['大丈夫', 'ありがとう', '大丈夫', 'これは長い文章なのでキャッシュしない'],
      parseFn,
    );
    expect(parseFn).toHaveBeenCalledTimes(1);
    expect(parseFn).toHaveBeenCalledWith(['大丈夫', 'ありがとう', 'これは長い文章なのでキャッシュしない']);
    expect(first.values).toEqual([
      'parsed:大丈夫',
      'parsed:ありがとう',
      'parsed:大丈夫',
      'parsed:これは長い文章なのでキャッシュしない',
    ]);
    expect(first.cacheHits).toBe(0);
    expect(first.batchDedupes).toBe(1);
    expect(first.parsed).toBe(3);

    // Second batch: short lines hit cache; long line is parsed again (but still deduped within the batch).
    const second = await cache.resolveBatch(
      ['大丈夫', 'ありがとう', 'これは長い文章なのでキャッシュしない', 'これは長い文章なのでキャッシュしない'],
      parseFn,
    );
    expect(parseFn).toHaveBeenCalledTimes(2);
    expect(parseFn).toHaveBeenLastCalledWith(['これは長い文章なのでキャッシュしない']);
    expect(second.cacheHits).toBe(2);
    expect(second.batchDedupes).toBe(1);
    expect(second.parsed).toBe(1);
    expect(second.values).toEqual([
      'parsed:大丈夫',
      'parsed:ありがとう',
      'parsed:これは長い文章なのでキャッシュしない',
      'parsed:これは長い文章なのでキャッシュしない',
    ]);
  });

  it('bounds memory by rotating generations when maxEntries is exceeded', async () => {
    const cache = new SentenceParseCache<number>({ maxEntries: 2, maxChars: 10 });
    const parseFn = vi.fn(async (misses: string[]) => misses.map((s) => s.length));

    await cache.resolveBatch(['a', 'bb'], parseFn); // current: {a, bb}
    await cache.resolveBatch(['ccc', 'dddd'], parseFn); // rotates: previous={a, bb}, current={ccc, dddd}
    await cache.resolveBatch(['eeeee'], parseFn); // rotates again: previous={ccc, dddd}, current={eeeee} -> 'a' evicted

    const res = await cache.resolveBatch(['a', 'eeeee'], parseFn);
    expect(res.cacheHits).toBe(1); // 'eeeee' hits, 'a' misses
    expect(res.parsed).toBe(1);
  });
});

describe('runPipelined', () => {
  it('overlaps parsing and writing while preserving strict write order and bounded prefetch', async () => {
    const pages = [1, 2, 3, 4];
    let readIdx = 0;
    let inFlight = 0;
    let maxInFlight = 0;
    const events: string[] = [];
    const written: number[] = [];

    await runPipelined<number, number>({
      prefetch: 2,
      readNext: async () => {
        if (readIdx >= pages.length) return null;
        const p = pages[readIdx++] as number;
        events.push(`read:${p}`);
        return p;
      },
      parsePage: async (p) => {
        inFlight++;
        maxInFlight = Math.max(maxInFlight, inFlight);
        events.push(`parse-start:${p}`);
        // Page 1 takes longer to parse than page 2, proving write order stays strictly 1, 2, 3, 4.
        await new Promise((r) => setTimeout(r, p === 1 ? 30 : 5));
        events.push(`parse-end:${p}`);
        inFlight--;
        return p * 10;
      },
      writePage: async (p, parsed) => {
        expect(parsed).toBe(p * 10);
        events.push(`write:${p}`);
        written.push(p);
        await new Promise((r) => setTimeout(r, 10));
      },
    });

    expect(written).toEqual([1, 2, 3, 4]);
    expect(maxInFlight).toBeLessThanOrEqual(2);
    // Page 2 started parsing before page 1 finished writing.
    expect(events.indexOf('parse-start:2')).toBeLessThan(events.indexOf('write:1'));
  });

  it('propagates parser failures cleanly', async () => {
    let n = 0;
    await expect(
      runPipelined<number, number>({
        prefetch: 2,
        readNext: async () => (n < 3 ? ++n : null),
        parsePage: async (p) => {
          if (p === 2) throw new Error('parse boom');
          return p;
        },
        writePage: async () => undefined,
      }),
    ).rejects.toThrow('parse boom');
  });
});

describe('formatEta', () => {
  it('formats seconds, minutes and hours cleanly', () => {
    expect(formatEta(0)).toBe('0s');
    expect(formatEta(42)).toBe('42s');
    expect(formatEta(125)).toBe('2m05s');
    expect(formatEta(3900)).toBe('1h05m');
  });
});
