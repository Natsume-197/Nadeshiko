import { AppDataSource } from '@config/database';
import { logger } from '@config/log';
import { lookupKeys } from '@app/services/dictionary/import/entries';
import {
  attributeToken,
  buildCompactWordAttributionLookup,
  EMPTY_WORD_ATTRIBUTION_LOOKUP,
  isCountableToken,
  tokenAttributionCacheKey,
  type AttributableToken,
  type CompactFormRow,
  type CompactSenseRow,
  type CompactWordRow,
  type LookupRow,
  type WordAttributionLookup,
} from './wordAttribution';

/** JMdict updates weekly; 24 hours bounds stale data during continuous indexing. */
const MAX_TTL_MS = 24 * 60 * 60 * 1000;
/** Drop the full compact snapshot after 15 minutes without bulk indexing/import calls so idle RAM stays low. */
const IDLE_EVICT_MS = 15 * 60 * 1000;
/** Bounded LRU for live Smart Search token attribution (~4–6 MB max, avoids holding full JMdict in the web process). */
const MAX_TOKEN_LRU_SIZE = 50_000;

let cached: { lookup: WordAttributionLookup; loadedAt: number } | null = null;
let pending: Promise<WordAttributionLookup> | null = null;
let idleTimer: ReturnType<typeof setTimeout> | null = null;

const tokenLru = new Map<string, number | null>();
let tokenLruCreatedAt = Date.now();

function scheduleIdleEviction(): void {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    idleTimer = null;
    cached = null;
  }, IDLE_EVICT_MS);
  idleTimer.unref();
}

function getTokenLru(key: string): number | null | undefined {
  if (Date.now() - tokenLruCreatedAt >= MAX_TTL_MS) {
    tokenLru.clear();
    tokenLruCreatedAt = Date.now();
    return undefined;
  }
  const hit = tokenLru.get(key);
  if (hit === undefined) return undefined;
  // Refresh LRU recency
  tokenLru.delete(key);
  tokenLru.set(key, hit);
  return hit;
}

function setTokenLru(key: string, value: number | null): void {
  if (tokenLru.has(key)) {
    tokenLru.delete(key);
  } else if (tokenLru.size >= MAX_TOKEN_LRU_SIZE) {
    const oldest = tokenLru.keys().next().value;
    if (oldest !== undefined) tokenLru.delete(oldest);
  }
  tokenLru.set(key, value);
}

async function loadFullSnapshot(): Promise<WordAttributionLookup> {
  try {
    if (!AppDataSource.isInitialized) {
      return EMPTY_WORD_ATTRIBUTION_LOOKUP;
    }

    const [wordsRes, formsRes, sensesRes, lookupRes] = await Promise.all([
      AppDataSource.query(
        `SELECT w.id, w.common, j.level AS jlpt, f.per_million
           FROM dict.word w
           LEFT JOIN dict.jlpt j ON j.word_id = w.id
           LEFT JOIN dict.frequency f ON f.word_id = w.id
          WHERE w.source = 'jmdict' AND w.active = true`,
      ) as Promise<CompactWordRow[]>,
      AppDataSource.query(
        `SELECT f.word_id, f.text, f.kana, f.common, f.tags, f.active
           FROM dict.form f
           JOIN dict.word w ON w.id = f.word_id
          WHERE w.source = 'jmdict' AND w.active = true
          ORDER BY f.word_id, f.idx`,
      ) as Promise<CompactFormRow[]>,
      AppDataSource.query(
        `SELECT s.word_id, s.pos, s.misc
           FROM dict.sense s
           JOIN dict.word w ON w.id = s.word_id
          WHERE w.source = 'jmdict' AND w.active = true AND s.lang = 'eng'
          ORDER BY s.word_id, s.idx`,
      ) as Promise<CompactSenseRow[]>,
      AppDataSource.query(
        `SELECT l.key, l.word_id
           FROM dict.lookup l
           JOIN dict.word w ON w.id = l.word_id
          WHERE w.source = 'jmdict' AND w.active = true`,
      ) as Promise<LookupRow[]>,
    ]);

    if (wordsRes.length === 0) {
      logger.warn('dict.word is empty; segments are indexed without wordIds');
      cached = { lookup: EMPTY_WORD_ATTRIBUTION_LOOKUP, loadedAt: Date.now() };
      scheduleIdleEviction();
      return EMPTY_WORD_ATTRIBUTION_LOOKUP;
    }

    const lookup = buildCompactWordAttributionLookup(wordsRes, formsRes, sensesRes, lookupRes);
    cached = { lookup, loadedAt: Date.now() };
    scheduleIdleEviction();
    return lookup;
  } catch (error) {
    // Indexing must not fail over wordIds. Keep previous snapshot if available; otherwise index without wordIds.
    if (cached) {
      logger.warn({ err: error }, 'Could not reload JMdict attribution lookup; keeping previous snapshot');
      scheduleIdleEviction();
      return cached.lookup;
    }
    logger.warn({ err: error }, 'Could not load JMdict attribution lookup; indexing without wordIds');
    return EMPTY_WORD_ATTRIBUTION_LOOKUP;
  } finally {
    pending = null;
  }
}

/**
 * Shared compact JMdict attribution snapshot for bulk operations (`SegmentIndexer`, Anki import).
 * Auto-evicts after 15 minutes of inactivity so idle web processes stay near baseline heap.
 */
export function loadWordAttributionLookup(): Promise<WordAttributionLookup> {
  if (cached) {
    scheduleIdleEviction();
    if (Date.now() - cached.loadedAt >= MAX_TTL_MS && !pending) {
      pending = loadFullSnapshot();
    }
    return Promise.resolve(cached.lookup);
  }
  pending ??= loadFullSnapshot();
  return pending;
}

/**
 * Attributes a batch of tokens for live Smart Search without loading all of JMdict into V8 heap.
 * Uses a bounded in-memory token LRU (~50k tuples) and resolves only cache misses via targeted Postgres batch
 * queries, using the exact same compact scorer as `SegmentIndexer`.
 */
export async function attributeTokensOnDemand(
  tokens: readonly AttributableToken[],
): Promise<Map<string, number | null>> {
  const results = new Map<string, number | null>();
  if (tokens.length === 0) return results;

  // Fast path: if a full compact snapshot is already warm (e.g. during/right after bulk indexing), reuse it directly.
  if (cached && cached.lookup.words.size > 0) {
    scheduleIdleEviction();
    for (const token of tokens) {
      if (!isCountableToken(token)) continue;
      const key = tokenAttributionCacheKey(token);
      if (results.has(key)) continue;
      const wid = attributeToken(token, cached.lookup);
      results.set(key, wid);
      setTokenLru(key, wid);
    }
    return results;
  }

  const misses = new Map<string, AttributableToken>();
  const lookupKeySet = new Set<string>();

  for (const token of tokens) {
    if (!isCountableToken(token)) continue;
    const cacheKey = tokenAttributionCacheKey(token);
    if (results.has(cacheKey) || misses.has(cacheKey)) continue;

    const hit = getTokenLru(cacheKey);
    if (hit !== undefined) {
      results.set(cacheKey, hit);
      continue;
    }

    misses.set(cacheKey, token);
    for (const k of lookupKeys(token.d)) {
      lookupKeySet.add(k);
    }
  }

  if (misses.size === 0 || !AppDataSource.isInitialized) {
    return results;
  }

  try {
    const keys = [...lookupKeySet];
    const lookupRes = (await AppDataSource.query(
      `SELECT l.key, l.word_id
         FROM dict.lookup l
         JOIN dict.word w ON w.id = l.word_id
        WHERE l.key = ANY($1::text[]) AND w.source = 'jmdict' AND w.active = true`,
      [keys],
    )) as LookupRow[];

    if (lookupRes.length === 0) {
      for (const cacheKey of misses.keys()) {
        results.set(cacheKey, null);
        setTokenLru(cacheKey, null);
      }
      return results;
    }

    const wordIds = [...new Set(lookupRes.map((r) => r.word_id))];
    const [wordsRes, formsRes, sensesRes] = await Promise.all([
      AppDataSource.query(
        `SELECT w.id, w.common, j.level AS jlpt, f.per_million
           FROM dict.word w
           LEFT JOIN dict.jlpt j ON j.word_id = w.id
           LEFT JOIN dict.frequency f ON f.word_id = w.id
          WHERE w.id = ANY($1::int[]) AND w.source = 'jmdict' AND w.active = true`,
        [wordIds],
      ) as Promise<CompactWordRow[]>,
      AppDataSource.query(
        `SELECT f.word_id, f.text, f.kana, f.common, f.tags, f.active
           FROM dict.form f
          WHERE f.word_id = ANY($1::int[])
          ORDER BY f.word_id, f.idx`,
        [wordIds],
      ) as Promise<CompactFormRow[]>,
      AppDataSource.query(
        `SELECT s.word_id, s.pos, s.misc
           FROM dict.sense s
          WHERE s.word_id = ANY($1::int[]) AND s.lang = 'eng'
          ORDER BY s.word_id, s.idx`,
        [wordIds],
      ) as Promise<CompactSenseRow[]>,
    ]);

    const miniLookup = buildCompactWordAttributionLookup(wordsRes, formsRes, sensesRes, lookupRes);

    for (const [cacheKey, token] of misses) {
      const wid = attributeToken(token, miniLookup);
      results.set(cacheKey, wid);
      setTokenLru(cacheKey, wid);
    }
  } catch (error) {
    logger.warn({ err: error }, 'Could not attribute Smart Search tokens on demand; returning unattributed tokens');
  }

  return results;
}

/** Drops the cached snapshot, idle timer, and on-demand token LRU, for tests. */
export function resetWordAttributionLookup(): void {
  if (idleTimer) {
    clearTimeout(idleTimer);
    idleTimer = null;
  }
  cached = null;
  pending = null;
  tokenLru.clear();
  tokenLruCreatedAt = Date.now();
}
