/**
 * Pure building blocks for `bin/reparseTokens.ts`:
 *  - `SentenceParseCache`: bounded two-generation cache + within-batch deduplication for pure `content -> tokens`.
 *  - `runPipelined`: overlaps reading, parsing, and writing while preserving strict page write order and bounded RAM.
 *  - `formatEta`: concise human-readable ETA for progress logs.
 */

export interface CacheBatchResult<T> {
  readonly values: T[];
  /** Entries satisfied directly from the cross-page LRU cache. */
  readonly cacheHits: number;
  /** Duplicate strings within this page that shared a single parse call. */
  readonly batchDedupes: number;
  /** Unique cache-miss strings sent to `parseFn`. */
  readonly parsed: number;
}

/**
 * Two-generation bounded cache for short, frequently repeated subtitle lines (`何？`, `うん`, `ありがとう`, `大丈夫`…).
 * Always deduplicates repeated strings within a batch too, regardless of length.
 */
export class SentenceParseCache<T> {
  private current = new Map<string, T>();
  private previous = new Map<string, T>();
  private readonly maxEntries: number;
  private readonly maxChars: number;

  constructor(options: { maxEntries?: number; maxChars?: number } = {}) {
    this.maxEntries = options.maxEntries ?? 40_000;
    this.maxChars = options.maxChars ?? 24;
  }

  private get(key: string): T | undefined {
    const hit = this.current.get(key);
    if (hit !== undefined) return hit;
    const old = this.previous.get(key);
    if (old !== undefined) {
      this.set(key, old);
      return old;
    }
    return undefined;
  }

  private set(key: string, value: T): void {
    if (key.length > this.maxChars) return;
    if (this.current.size >= this.maxEntries) {
      this.previous = this.current;
      this.current = new Map();
    }
    this.current.set(key, value);
  }

  async resolveBatch(
    texts: readonly string[],
    parseFn: (misses: string[]) => Promise<T[]>,
  ): Promise<CacheBatchResult<T>> {
    const values = new Array<T>(texts.length);
    const missTexts: string[] = [];
    const missPositions = new Map<string, number[]>();
    let cacheHits = 0;
    let batchDedupes = 0;

    for (let i = 0; i < texts.length; i++) {
      const text = texts[i] as string;
      const cached = this.get(text);
      if (cached !== undefined) {
        values[i] = cached;
        cacheHits++;
        continue;
      }
      const existing = missPositions.get(text);
      if (existing) {
        existing.push(i);
        batchDedupes++;
      } else {
        missPositions.set(text, [i]);
        missTexts.push(text);
      }
    }

    if (missTexts.length > 0) {
      const parsed = await parseFn(missTexts);
      if (parsed.length !== missTexts.length) {
        throw new Error(`parseFn returned ${parsed.length} results for ${missTexts.length} inputs`);
      }
      for (let m = 0; m < missTexts.length; m++) {
        const text = missTexts[m] as string;
        const result = parsed[m] as T;
        this.set(text, result);
        const positions = missPositions.get(text) as number[];
        for (const pos of positions) values[pos] = result;
      }
    }

    return { values, cacheHits, batchDedupes, parsed: missTexts.length };
  }
}

export interface PipelineOptions<Page, Parsed> {
  /** Read the next page in strict order; return `null` when exhausted. */
  readNext: () => Promise<Page | null>;
  /** Parse one page (may run concurrently with the previous page's write). */
  parsePage: (page: Page) => Promise<Parsed>;
  /** Persist one parsed page; always called in strict read order, one at a time. */
  writePage: (page: Page, parsed: Parsed) => Promise<void>;
  /** Maximum number of parsed/parsing pages held ahead of the writer (default 2). */
  prefetch?: number;
}

/**
 * Bounded 3-stage pipeline: overlaps reading, parsing, and writing while guaranteeing strict write order and bounded
 * memory (at most `prefetch` pages in flight ahead of the writer).
 */
export async function runPipelined<Page, Parsed>(options: PipelineOptions<Page, Parsed>): Promise<void> {
  const { readNext, parsePage, writePage } = options;
  const maxInFlight = Math.max(1, options.prefetch ?? 2);

  type Entry = { page: Page; parsed: Promise<Parsed> };
  const queue: Entry[] = [];
  let eof = false;

  const fill = async () => {
    while (!eof && queue.length < maxInFlight) {
      const page = await readNext();
      if (page === null) {
        eof = true;
        break;
      }
      const parsed = parsePage(page);
      // Attach a noop catch so a rejected prefetch never becomes an unhandled rejection before the writer awaits it.
      parsed.catch(() => undefined);
      queue.push({ page, parsed });
    }
  };

  await fill();
  while (queue.length > 0) {
    const head = queue.shift() as Entry;
    const parsed = await head.parsed;
    // Now that `head` finished parsing, start reading/parsing the replacement page while we write `head`.
    const refill = fill();
    try {
      await writePage(head.page, parsed);
    } catch (error) {
      await refill.catch(() => undefined);
      throw error;
    }
    await refill;
  }
}

export function formatEta(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0s';
  const rounded = Math.round(seconds);
  const h = Math.floor(rounded / 3600);
  const m = Math.floor((rounded % 3600) / 60);
  const s = rounded % 60;
  if (h > 0) return `${h}h${String(m).padStart(2, '0')}m`;
  if (m > 0) return `${m}m${String(s).padStart(2, '0')}s`;
  return `${s}s`;
}
