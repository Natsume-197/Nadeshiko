/**
 * Elasticsearch comprehension filter ("Sentences at your level", task 56).
 *
 * Uses a Painless `script` filter over `doc['wordIds']` (`doc_values` only, unindexed).
 * For large vocabulary profiles (> 512 words), packs dense JMdict IDs (`1,000,000..2,900,000`) into a
 * UTF-16 15-bit-per-char bitset string (`PackedWordIdSet`) for O(1) `charAt` lookup with zero per-doc
 * allocation and ~3x smaller JSON payload than a raw integer array; any out-of-window IDs fall back to
 * a tiny sorted `overflow` array. Small sets (<= 512 words) use `overflow` directly with no bitset overhead.
 */

import type { estypes } from '@elastic/elasticsearch';

export type ComprehensionLevel = 0 | 1 | 2 | 3;
export type ComprehensionMode = 'exact' | 'at_most';

const DENSE_WINDOW_MIN = 1_000_000;
const DENSE_WINDOW_MAX = 2_900_000;
const PACKED_BITSET_THRESHOLD = 512;
const BITS_PER_CHAR = 15;
const CHAR_OFFSET = 0x0100;

export interface PackedWordIdSet {
  /** UTF-16 string packing 15 bits per char (codepoint = 0x0100 + 15-bit mask). Empty when using `overflow` only. */
  bits: string;
  minId: number;
  maxId: number;
  /** Sorted distinct IDs outside `[minId, maxId]` (or all IDs when `ids.length <= 512`). */
  overflow: readonly number[];
}

/** Encodes a sorted distinct ID list into an O(1) Painless-ready `PackedWordIdSet`. */
export function packWordIdSet(sortedIds: readonly number[]): PackedWordIdSet {
  if (sortedIds.length <= PACKED_BITSET_THRESHOLD) {
    return { bits: '', minId: 0, maxId: -1, overflow: sortedIds };
  }

  let minId = Number.POSITIVE_INFINITY;
  let maxId = Number.NEGATIVE_INFINITY;
  let denseCount = 0;

  for (let i = 0; i < sortedIds.length; i++) {
    const id = sortedIds[i]!;
    if (id >= DENSE_WINDOW_MIN && id <= DENSE_WINDOW_MAX) {
      if (id < minId) minId = id;
      if (id > maxId) maxId = id;
      denseCount++;
    }
  }

  if (denseCount <= PACKED_BITSET_THRESHOLD) {
    return { bits: '', minId: 0, maxId: -1, overflow: sortedIds };
  }

  const charCount = Math.floor((maxId - minId) / BITS_PER_CHAR) + 1;
  const masks = new Uint16Array(charCount);
  const overflow: number[] = [];

  for (let i = 0; i < sortedIds.length; i++) {
    const id = sortedIds[i]!;
    if (id >= minId && id <= maxId) {
      const off = id - minId;
      const idx = Math.floor(off / BITS_PER_CHAR);
      masks[idx] = (masks[idx] ?? 0) | (1 << (off - idx * BITS_PER_CHAR));
    } else {
      overflow.push(id);
    }
  }

  // Build UTF-16 string in chunks to avoid call-stack limits on String.fromCharCode.
  const chunks: string[] = [];
  const CHUNK = 8192;
  for (let i = 0; i < charCount; i += CHUNK) {
    const end = Math.min(i + CHUNK, charCount);
    const codes = new Array<number>(end - i);
    for (let j = i; j < end; j++) {
      codes[j - i] = CHAR_OFFSET + masks[j]!;
    }
    chunks.push(String.fromCharCode(...codes));
  }

  return { bits: chunks.join(''), minId, maxId, overflow };
}

/** Pure JS membership check mirroring the Painless lookup (used by unit tests). */
export function packedWordIdSetHas(packed: PackedWordIdSet, id: number): boolean {
  if (packed.bits.length > 0 && id >= packed.minId && id <= packed.maxId) {
    const off = id - packed.minId;
    const idx = Math.floor(off / BITS_PER_CHAR);
    return ((packed.bits.charCodeAt(idx) - CHAR_OFFSET) & (1 << (off - idx * BITS_PER_CHAR))) !== 0;
  }
  const ov = packed.overflow;
  let lo = 0;
  let hi = ov.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const v = ov[mid]!;
    if (v === id) return true;
    if (v < id) lo = mid + 1;
    else hi = mid - 1;
  }
  return false;
}

export interface ComprehensionFilterOptions {
  /** Sorted distinct JMdict word ids the reader knows (ignored if `packedKnown` is provided). */
  knownIds: readonly number[];
  /** Sorted distinct JMdict word ids the reader explicitly ignores (ignored if `packedIgnored` is provided). */
  ignoredIds?: readonly number[];
  /** Optional pre-encoded known bitset from `VocabularyProfileCache`. */
  packedKnown?: PackedWordIdSet;
  /** Optional pre-encoded ignored bitset from `VocabularyProfileCache`. */
  packedIgnored?: PackedWordIdSet;
  /** Target number of unknown words (0..3). */
  level: ComprehensionLevel;
  /** `exact` = exactly N unknown words; `at_most` = 0..N unknown words. */
  mode: ComprehensionMode;
}

/**
 * Painless script matching `computeComprehension` in `wordAttribution.ts` 1:1:
 * - Sentences with 0 countable `wordIds` (or where every countable word is `ignored`) are "not rated" -> `false`.
 * - Each non-ignored word not in `known` increments `unknown`; early-exits if `unknown > params.n`.
 */
const COMPREHENSION_FILTER_SCRIPT = `
  int len = doc['wordIds'].size();
  if (len == 0) return false;
  String kBits = params.kBits;
  int kBitsLen = kBits.length();
  int kMin = params.kMin;
  int kMax = params.kMax;
  List kOv = params.kOv;
  int kOvSize = kOv.size();
  String iBits = params.iBits;
  int iBitsLen = iBits.length();
  int iMin = params.iMin;
  int iMax = params.iMax;
  List iOv = params.iOv;
  int iOvSize = iOv.size();
  int unknown = 0;
  int rated = 0;
  int target = params.n;
  for (int i = 0; i < len; i++) {
    int id = (int) doc['wordIds'][i];
    if (iBitsLen > 0 && id >= iMin && id <= iMax) {
      int off = id - iMin;
      int idx = off / 15;
      if ((((int) iBits.charAt(idx) - 256) & (1 << (off - idx * 15))) != 0) continue;
    } else if (iOvSize > 0) {
      int ilo = 0;
      int ihi = iOvSize - 1;
      boolean isIgn = false;
      while (ilo <= ihi) {
        int imid = (ilo + ihi) >>> 1;
        int iv = (int) iOv.get(imid);
        if (iv == id) { isIgn = true; break; }
        if (iv < id) ilo = imid + 1;
        else ihi = imid - 1;
      }
      if (isIgn) continue;
    }
    rated++;
    boolean found = false;
    if (kBitsLen > 0 && id >= kMin && id <= kMax) {
      int off = id - kMin;
      int idx = off / 15;
      found = (((int) kBits.charAt(idx) - 256) & (1 << (off - idx * 15))) != 0;
    } else if (kOvSize > 0) {
      int lo = 0;
      int hi = kOvSize - 1;
      while (lo <= hi) {
        int mid = (lo + hi) >>> 1;
        int v = (int) kOv.get(mid);
        if (v == id) { found = true; break; }
        if (v < id) lo = mid + 1;
        else hi = mid - 1;
      }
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
  String kBits = params.kBits;
  int kBitsLen = kBits.length();
  int kMin = params.kMin;
  int kMax = params.kMax;
  List kOv = params.kOv;
  int kOvSize = kOv.size();
  String iBits = params.iBits;
  int iBitsLen = iBits.length();
  int iMin = params.iMin;
  int iMax = params.iMax;
  List iOv = params.iOv;
  int iOvSize = iOv.size();
  int unknown = 0;
  int rated = 0;
  for (int i = 0; i < len; i++) {
    int id = (int) doc['wordIds'][i];
    if (iBitsLen > 0 && id >= iMin && id <= iMax) {
      int off = id - iMin;
      int idx = off / 15;
      if ((((int) iBits.charAt(idx) - 256) & (1 << (off - idx * 15))) != 0) continue;
    } else if (iOvSize > 0) {
      int ilo = 0;
      int ihi = iOvSize - 1;
      boolean isIgn = false;
      while (ilo <= ihi) {
        int imid = (ilo + ihi) >>> 1;
        int iv = (int) iOv.get(imid);
        if (iv == id) { isIgn = true; break; }
        if (iv < id) ilo = imid + 1;
        else ihi = imid - 1;
      }
      if (isIgn) continue;
    }
    rated++;
    boolean found = false;
    if (kBitsLen > 0 && id >= kMin && id <= kMax) {
      int off = id - kMin;
      int idx = off / 15;
      found = (((int) kBits.charAt(idx) - 256) & (1 << (off - idx * 15))) != 0;
    } else if (kOvSize > 0) {
      int lo = 0;
      int hi = kOvSize - 1;
      while (lo <= hi) {
        int mid = (lo + hi) >>> 1;
        int v = (int) kOv.get(mid);
        if (v == id) { found = true; break; }
        if (v < id) lo = mid + 1;
        else hi = mid - 1;
      }
    }
    if (!found) {
      unknown++;
      if (unknown > 3) return -1;
    }
  }
  return rated == 0 ? -1 : unknown;
`;

export function buildComprehensionFilterClause(options: ComprehensionFilterOptions): estypes.QueryDslQueryContainer {
  const known = options.packedKnown ?? packWordIdSet(options.knownIds);
  const ignored = options.packedIgnored ?? packWordIdSet(options.ignoredIds ?? []);
  return {
    script: {
      script: {
        source: COMPREHENSION_FILTER_SCRIPT,
        params: {
          kBits: known.bits,
          kMin: known.minId,
          kMax: known.maxId,
          kOv: known.overflow,
          iBits: ignored.bits,
          iMin: ignored.minId,
          iMax: ignored.maxId,
          iOv: ignored.overflow,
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
  packedKnown?: PackedWordIdSet,
  packedIgnored?: PackedWordIdSet,
): estypes.AggregationsAggregationContainer {
  const known = packedKnown ?? packWordIdSet(knownIds);
  const ignored = packedIgnored ?? packWordIdSet(ignoredIds);
  return {
    terms: {
      script: {
        source: COMPREHENSION_COUNTS_SCRIPT,
        params: {
          kBits: known.bits,
          kMin: known.minId,
          kMax: known.maxId,
          kOv: known.overflow,
          iBits: ignored.bits,
          iMin: ignored.minId,
          iMax: ignored.maxId,
          iOv: ignored.overflow,
        },
      },
      value_type: 'long',
      size: 5,
    },
  };
}

/**
 * Single-pass `scripted_metric` sub-aggregation for per-title comprehension stats.
 * Accumulates `[i0Count, i1Count, totalRated, knownWordOccurrences, totalWordOccurrences, i2Count, uniqueKnownWords, uniqueTotalWords]`
 * per media bucket using the same O(1) packed bitset lookup.
 */
const MEDIA_COMP_INIT_SCRIPT = `
  state.acc = new long[] {0L, 0L, 0L, 0L, 0L, 0L};
  state.uniqTotal = new HashSet();
  state.uniqKnown = new HashSet();
`;

const MEDIA_COMP_MAP_SCRIPT = `
  int len = doc['wordIds'].size();
  if (len == 0) return;
  String kBits = params.kBits;
  int kBitsLen = kBits.length();
  int kMin = params.kMin;
  int kMax = params.kMax;
  List kOv = params.kOv;
  int kOvSize = kOv.size();
  String iBits = params.iBits;
  int iBitsLen = iBits.length();
  int iMin = params.iMin;
  int iMax = params.iMax;
  List iOv = params.iOv;
  int iOvSize = iOv.size();
  int unknown = 0;
  int rated = 0;
  int knownHits = 0;
  for (int i = 0; i < len; i++) {
    int id = (int) doc['wordIds'][i];
    if (iBitsLen > 0 && id >= iMin && id <= iMax) {
      int off = id - iMin;
      int idx = off / 15;
      if ((((int) iBits.charAt(idx) - 256) & (1 << (off - idx * 15))) != 0) continue;
    } else if (iOvSize > 0) {
      int ilo = 0;
      int ihi = iOvSize - 1;
      boolean isIgn = false;
      while (ilo <= ihi) {
        int imid = (ilo + ihi) >>> 1;
        int iv = (int) iOv.get(imid);
        if (iv == id) { isIgn = true; break; }
        if (iv < id) ilo = imid + 1;
        else ihi = imid - 1;
      }
      if (isIgn) continue;
    }
    rated++;
    boolean found = false;
    if (kBitsLen > 0 && id >= kMin && id <= kMax) {
      int off = id - kMin;
      int idx = off / 15;
      found = (((int) kBits.charAt(idx) - 256) & (1 << (off - idx * 15))) != 0;
    } else if (kOvSize > 0) {
      int lo = 0;
      int hi = kOvSize - 1;
      while (lo <= hi) {
        int mid = (lo + hi) >>> 1;
        int v = (int) kOv.get(mid);
        if (v == id) { found = true; break; }
        if (v < id) lo = mid + 1;
        else hi = mid - 1;
      }
    }
    if (found) {
      knownHits++;
      state.uniqKnown.add(id);
    } else {
      unknown++;
    }
    state.uniqTotal.add(id);
  }
  if (rated == 0) return;
  long[] a = state.acc;
  if (unknown == 0) a[0] += 1L;
  else if (unknown == 1) a[1] += 1L;
  else if (unknown == 2) a[5] += 1L;
  a[2] += 1L;
  a[3] += (long) knownHits;
  a[4] += (long) rated;
`;

const MEDIA_COMP_COMBINE_SCRIPT = `
  Map m = new HashMap();
  m.put('acc', state.acc);
  m.put('ut', new ArrayList(state.uniqTotal));
  m.put('uk', new ArrayList(state.uniqKnown));
  return m;
`;

const MEDIA_COMP_REDUCE_SCRIPT = `
  long[] total = new long[] {0L, 0L, 0L, 0L, 0L, 0L, 0L, 0L};
  Set ut = new HashSet();
  Set uk = new HashSet();
  for (s in states) {
    if (s == null) continue;
    def a = s.get('acc');
    for (int i = 0; i < 6; i++) total[i] += ((Number) a[i]).longValue();
    ut.addAll(s.get('ut'));
    uk.addAll(s.get('uk'));
  }
  total[6] = (long) uk.size();
  total[7] = (long) ut.size();
  return total;
`;

export function buildMediaComprehensionAgg(
  knownIds: readonly number[],
  ignoredIds: readonly number[] = [],
  packedKnown?: PackedWordIdSet,
  packedIgnored?: PackedWordIdSet,
): estypes.AggregationsAggregationContainer {
  const known = packedKnown ?? packWordIdSet(knownIds);
  const ignored = packedIgnored ?? packWordIdSet(ignoredIds);
  return {
    scripted_metric: {
      init_script: { source: MEDIA_COMP_INIT_SCRIPT },
      map_script: { source: MEDIA_COMP_MAP_SCRIPT },
      combine_script: { source: MEDIA_COMP_COMBINE_SCRIPT },
      reduce_script: { source: MEDIA_COMP_REDUCE_SCRIPT },
      params: {
        kBits: known.bits,
        kMin: known.minId,
        kMax: known.maxId,
        kOv: known.overflow,
        iBits: ignored.bits,
        iMin: ignored.minId,
        iMax: ignored.maxId,
        iOv: ignored.overflow,
      },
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
