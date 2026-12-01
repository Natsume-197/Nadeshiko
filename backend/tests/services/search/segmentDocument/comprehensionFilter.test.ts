import { describe, expect, it } from 'vitest';
import {
  buildComprehensionCountsAgg,
  buildComprehensionFilterClause,
  packedWordIdSetHas,
  packWordIdSet,
  SmartSearchSemaphore,
} from '@app/services/search/segmentDocument/comprehensionFilter';

describe('comprehensionFilter', () => {
  it('uses compact overflow arrays for small sets (<= 512 ids)', () => {
    const clause = buildComprehensionFilterClause({
      knownIds: [100, 200, 300],
      ignoredIds: [400],
      level: 1,
      mode: 'exact',
    }) as any;

    expect(clause.script.script.params).toEqual({
      kBits: '',
      kMin: 0,
      kMax: -1,
      kOv: [100, 200, 300],
      iBits: '',
      iMin: 0,
      iMax: -1,
      iOv: [400],
      n: 1,
      exact: true,
    });
    expect(clause.script.script.source).toContain("doc['wordIds']");
  });

  it('packs large dense JMdict sets into an O(1) UTF-16 bitset while preserving outliers in overflow', () => {
    const ids: number[] = [500_000];
    for (let i = 0; i < 2000; i++) ids.push(1_000_000 + i * 73);
    ids.push(9_999_999);

    const packed = packWordIdSet(ids);
    expect(packed.bits.length).toBeGreaterThan(0);
    expect(packed.minId).toBe(1_000_000);
    expect(packed.maxId).toBe(1_000_000 + 1999 * 73);
    expect(packed.overflow).toEqual([500_000, 9_999_999]);

    for (const id of ids) {
      expect(packedWordIdSetHas(packed, id)).toBe(true);
    }
    expect(packedWordIdSetHas(packed, 1_000_001)).toBe(false);
    expect(packedWordIdSetHas(packed, 999_999)).toBe(false);
    expect(packedWordIdSetHas(packed, 9_999_998)).toBe(false);
  });

  it('builds a single-pass 4-class counts aggregation', () => {
    const agg = buildComprehensionCountsAgg([100, 200], [300]) as any;
    expect(agg.terms.size).toBe(5);
    expect(agg.terms.script.params).toEqual({
      kBits: '',
      kMin: 0,
      kMax: -1,
      kOv: [100, 200],
      iBits: '',
      iMin: 0,
      iMax: -1,
      iOv: [300],
    });
  });

  it('enforces the concurrency ceiling and returns busy without throwing when saturated', async () => {
    const sem = new SmartSearchSemaphore(1);
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });

    const first = sem.run(async () => {
      await gate;
      return 'ok';
    }, 50);

    const second = await sem.run(async () => 'should-not-run', 30);
    expect(second).toEqual({ busy: true });

    release();
    expect(await first).toEqual({ busy: false, value: 'ok' });
  });
});
