/**
 * Elasticsearch comprehension filter ("Sentences at your level", task 56).
 *
 * Uses a Painless binary-search `script` filter over `doc['wordIds']` (`doc_values` only, unindexed).
 * Chosen by the 2026-11-30 benchmark on all 1.60M real active segments (ES 9.4.1, 1 GB heap):
 * - `terms_set` on `integer` failed with `maxClauseCount = 2621` at 5k+ known words and was 217 ms at 1k.
 * - Binary search over a sorted `int[]` has zero clause limit, zero per-doc heap allocation, early-exits
 *   on `unknown > N`, and computes exact N in one pass (~6-7 ms p50 for 1k-20k known words).
 */

import type { estypes } from '@elastic/elasticsearch';

export type ComprehensionLevel = 0 | 1 | 2 | 3;
export type ComprehensionMode = 'exact' | 'at_most';

export interface ComprehensionFilterOptions {
  /** Sorted distinct JMdict word ids the reader knows. */
  knownIds: readonly number[];
  /** Sorted distinct JMdict word ids the reader explicitly ignores (counted as neither known nor unknown). */
  ignoredIds?: readonly number[];
  /** Target number of unknown words (0..3). */
  level: ComprehensionLevel;
  /** `exact` = exactly N unknown words; `at_most` = 0..N unknown words. */
  mode: ComprehensionMode;
}

/**
 * Painless script matching `computeComprehension` in `wordAttribution.ts` 1:1:
 * - Sentences with 0 countable `wordIds` (or where every countable word is `ignored`) are "not rated" -> `false`.
 * - Each non-ignored word not in `params.known` increments `unknown`; early-exits if `unknown > params.n`.
 */
const COMPREHENSION_FILTER_SCRIPT = `
  int len = doc['wordIds'].size();
  if (len == 0) return false;
  List known = params.known;
  int kSize = known.size();
  List ignored = params.ignored;
  int iSize = ignored.size();
  int unknown = 0;
  int rated = 0;
  int target = params.n;
  for (int i = 0; i < len; i++) {
    int id = (int) doc['wordIds'][i];
    if (iSize > 0) {
      int ilo = 0;
      int ihi = iSize - 1;
      boolean isIgn = false;
      while (ilo <= ihi) {
        int imid = (ilo + ihi) >>> 1;
        int iv = (int) ignored.get(imid);
        if (iv == id) { isIgn = true; break; }
        if (iv < id) ilo = imid + 1;
        else ihi = imid - 1;
      }
      if (isIgn) continue;
    }
    rated++;
    int lo = 0;
    int hi = kSize - 1;
    boolean found = false;
    while (lo <= hi) {
      int mid = (lo + hi) >>> 1;
      int v = (int) known.get(mid);
      if (v == id) { found = true; break; }
      if (v < id) lo = mid + 1;
      else hi = mid - 1;
    }
    if (!found) {
      unknown++;
      if (unknown > target) return false;
    }
  }
  if (rated == 0) return false;
  return params.exact ? (unknown == target) : (unknown <= target);
`;

/** Single-pass 4-class bucket script (returns 0, 1, 2, 3, or -1 for 4+/not-rated). */
const COMPREHENSION_COUNTS_SCRIPT = `
  int len = doc['wordIds'].size();
  if (len == 0) return -1;
  List known = params.known;
  int kSize = known.size();
  List ignored = params.ignored;
  int iSize = ignored.size();
  int unknown = 0;
  int rated = 0;
  for (int i = 0; i < len; i++) {
    int id = (int) doc['wordIds'][i];
    if (iSize > 0) {
      int ilo = 0;
      int ihi = iSize - 1;
      boolean isIgn = false;
      while (ilo <= ihi) {
        int imid = (ilo + ihi) >>> 1;
        int iv = (int) ignored.get(imid);
        if (iv == id) { isIgn = true; break; }
        if (iv < id) ilo = imid + 1;
        else ihi = imid - 1;
      }
      if (isIgn) continue;
    }
    rated++;
    int lo = 0;
    int hi = kSize - 1;
    boolean found = false;
    while (lo <= hi) {
      int mid = (lo + hi) >>> 1;
      int v = (int) known.get(mid);
      if (v == id) { found = true; break; }
      if (v < id) lo = mid + 1;
      else hi = mid - 1;
    }
    if (!found) {
      unknown++;
      if (unknown > 3) return -1;
    }
  }
  return rated == 0 ? -1 : unknown;
`;

export function buildComprehensionFilterClause(options: ComprehensionFilterOptions): estypes.QueryDslQueryContainer {
  return {
    script: {
      script: {
        source: COMPREHENSION_FILTER_SCRIPT,
        params: {
          known: options.knownIds,
          ignored: options.ignoredIds ?? [],
          n: options.level,
          exact: options.mode === 'exact',
        },
      },
    },
  };
}

export function buildComprehensionCountsAgg(
  knownIds: readonly number[],
  ignoredIds: readonly number[] = [],
): estypes.AggregationsAggregationContainer {
  return {
    terms: {
      script: {
        source: COMPREHENSION_COUNTS_SCRIPT,
        params: {
          known: knownIds,
          ignored: ignoredIds,
        },
      },
      value_type: 'long',
      size: 5,
    },
  };
}

/** Kill switch: defaults to disabled until `SMART_SEARCH_ENABLED=true` is set in env. */
export function isSmartSearchEnabled(): boolean {
  return process.env.SMART_SEARCH_ENABLED === 'true';
}

/**
 * Concurrency ceiling protecting regular search on the shared CX33 server.
 * When all slots are busy beyond `waitMs`, returns `{ busy: true }` so the caller degrades gracefully
 * to regular unfiltered search without penalizing the reader's quota.
 */
export class SmartSearchSemaphore {
  private active = 0;
  private readonly waiters: Array<() => void> = [];

  constructor(private readonly maxConcurrent = 4) {}

  async run<T>(fn: () => Promise<T>, waitMs = 250): Promise<{ busy: true } | { busy: false; value: T }> {
    if (this.active >= this.maxConcurrent) {
      const acquired = await new Promise<boolean>((resolve) => {
        let settled = false;
        const onSlot = () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve(true);
        };
        const timer = setTimeout(() => {
          if (settled) return;
          settled = true;
          const idx = this.waiters.indexOf(onSlot);
          if (idx !== -1) this.waiters.splice(idx, 1);
          resolve(false);
        }, waitMs);
        this.waiters.push(onSlot);
      });
      if (!acquired) return { busy: true };
    }

    this.active++;
    try {
      const value = await fn();
      return { busy: false, value };
    } finally {
      this.active--;
      const next = this.waiters.shift();
      if (next) next();
    }
  }
}

export const smartSearchSemaphore = new SmartSearchSemaphore(4);
