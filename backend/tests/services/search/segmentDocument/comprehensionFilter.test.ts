import { describe, expect, it } from 'vitest';
import {
  buildComprehensionCountsAgg,
  buildComprehensionFilterClause,
  SmartSearchSemaphore,
} from '@app/services/search/segmentDocument/comprehensionFilter';

describe('comprehensionFilter', () => {
  it('builds a Painless binary-search script filter with sorted known and ignored params', () => {
    const clause = buildComprehensionFilterClause({
      knownIds: [100, 200, 300],
      ignoredIds: [400],
      level: 1,
      mode: 'exact',
    }) as any;

    expect(clause.script.script.params).toEqual({
      known: [100, 200, 300],
      ignored: [400],
      n: 1,
      exact: true,
    });
    expect(clause.script.script.source).toContain("doc['wordIds']");
  });

  it('builds a single-pass 4-class counts aggregation', () => {
    const agg = buildComprehensionCountsAgg([100, 200], [300]) as any;
    expect(agg.terms.size).toBe(5);
    expect(agg.terms.script.params).toEqual({ known: [100, 200], ignored: [300] });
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
