import { AppDataSource } from '@config/database';
import { logger } from '@config/log';
import { lookupKeys } from '@app/services/dictionary/import/entries';
import { dictionaryVersion } from '@app/services/dictionary/version';
import {
  addCompactRows,
  attributeToken,
  buildCompactWordAttributionLookup,
  createWordAttributionLookup,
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
/**
 * Words read per step of a snapshot load. All of JMdict's rows at once hold several times the memory of the snapshot
 * built from them and block the event loop for seconds: a reload in the web process ran it out of heap.
 */
const LOAD_BATCH_WORDS = 5_000;
/** Bounded LRU for live Smart Search token attribution (~4–6 MB max), used while the full snapshot is not loaded. */
const MAX_TOKEN_LRU_SIZE = 50_000;

let cached: { lookup: WordAttributionLookup; version: string; checkedAt: number } | null = null;
let pending: Promise<WordAttributionLookup> | null = null;

const tokenLru = new Map<string, number | null>();
let tokenLruCreatedAt = Date.now();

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

/** Reads every active JMdict word, a slice of ids at a time, so only one slice of rows is in memory at once. */
async function readSnapshot(): Promise<WordAttributionLookup> {
  const lookup = createWordAttributionLookup();
  let after = 0;
  for (;;) {
    const words: CompactWordRow[] = await AppDataSource.query(
      `SELECT w.id, w.common, j.level AS jlpt, f.per_million
         FROM dict.word w
         LEFT JOIN dict.jlpt j ON j.word_id = w.id
         LEFT JOIN dict.frequency f ON f.word_id = w.id
        WHERE w.source = 'jmdict' AND w.active = true AND w.id > $1
        ORDER BY w.id
        LIMIT $2`,
      [after, LOAD_BATCH_WORDS],
    );
    const last = words.at(-1)?.id;
    if (last === undefined) break;

    const [forms, senses, keys] = await Promise.all([
      AppDataSource.query(
        `SELECT f.word_id, f.text, f.kana, f.common, f.tags, f.active
           FROM dict.form f
           JOIN dict.word w ON w.id = f.word_id
          WHERE w.source = 'jmdict' AND w.active = true AND f.word_id > $1 AND f.word_id <= $2
          ORDER BY f.word_id, f.idx`,
        [after, last],
      ) as Promise<CompactFormRow[]>,
      AppDataSource.query(
        `SELECT s.word_id, s.pos, s.misc
           FROM dict.sense s
           JOIN dict.word w ON w.id = s.word_id
          WHERE w.source = 'jmdict' AND w.active = true AND s.lang = 'eng' AND s.word_id > $1 AND s.word_id <= $2
          ORDER BY s.word_id, s.idx`,
        [after, last],
      ) as Promise<CompactSenseRow[]>,
      AppDataSource.query(
        `SELECT l.key, l.word_id
           FROM dict.lookup l
           JOIN dict.word w ON w.id = l.word_id
          WHERE w.source = 'jmdict' AND w.active = true AND l.word_id > $1 AND l.word_id <= $2
          ORDER BY l.word_id, l.form_idx`,
        [after, last],
      ) as Promise<LookupRow[]>,
    ]);
    addCompactRows(lookup, words, forms, senses, keys);

    if (words.length < LOAD_BATCH_WORDS) break;
    after = last;
  }
  return lookup;
}

async function loadFullSnapshot(): Promise<WordAttributionLookup> {
  try {
    if (!AppDataSource.isInitialized) {
      return EMPTY_WORD_ATTRIBUTION_LOOKUP;
    }

    // Read before the rows: an import that lands during the load is picked up at the next check.
    const version = await dictionaryVersion(AppDataSource);
    if (cached && cached.version === version) {
      cached.checkedAt = Date.now();
      return cached.lookup;
    }

    const lookup = await readSnapshot();
    if (lookup.words.size === 0) {
      // A background refresh that reads an empty dictionary keeps the snapshot already loaded.
      if (cached && cached.lookup.words.size > 0) {
        logger.warn('dict.word is empty; keeping the previous JMdict attribution snapshot');
        cached.checkedAt = Date.now();
        return cached.lookup;
      }
      logger.warn('dict.word is empty; segments are indexed without wordIds');
      cached = { lookup: EMPTY_WORD_ATTRIBUTION_LOOKUP, version, checkedAt: Date.now() };
      return EMPTY_WORD_ATTRIBUTION_LOOKUP;
    }

    cached = { lookup, version, checkedAt: Date.now() };
    return lookup;
  } catch (error) {
    // Indexing must not fail over wordIds. Keep previous snapshot if available; otherwise index without wordIds.
    if (cached) {
      logger.warn({ err: error }, 'Could not reload JMdict attribution lookup; keeping previous snapshot');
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
 * Kept resident for the life of the process (preloaded at boot), so an Anki import never waits for it to reload.
 * Every 24 hours the first caller has it checked in the background, and it is read again only if the dictionary
 * changed: callers keep getting the current snapshot until the new one is ready, and a failed reload keeps the
 * current one.
 */
export function loadWordAttributionLookup(): Promise<WordAttributionLookup> {
  if (cached) {
    if (Date.now() - cached.checkedAt >= MAX_TTL_MS && !pending) {
      pending = loadFullSnapshot();
    }
    return Promise.resolve(cached.lookup);
  }
  pending ??= loadFullSnapshot();
  return pending;
}

/** The snapshot if it is already in memory, else an empty one: a search does not wait for the dictionary to load. */
export function loadedWordAttributionLookup(): WordAttributionLookup {
  return cached?.lookup ?? EMPTY_WORD_ATTRIBUTION_LOOKUP;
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

  // Fast path: the full compact snapshot is resident after boot, so live Smart Search normally reuses it directly.
  if (cached && cached.lookup.words.size > 0) {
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
    if (token.w !== undefined) {
      results.set(cacheKey, token.w || null);
      continue;
    }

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
    // In the order of the full snapshot: of two words with the same score the first one is taken.
    const lookupRes = (await AppDataSource.query(
      `SELECT l.key, l.word_id
         FROM dict.lookup l
         JOIN dict.word w ON w.id = l.word_id
        WHERE l.key = ANY($1::text[]) AND w.source = 'jmdict' AND w.active = true
        ORDER BY l.word_id, l.form_idx`,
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

/** Drops the cached snapshot and on-demand token LRU, for tests. */
export function resetWordAttributionLookup(): void {
  cached = null;
  pending = null;
  tokenLru.clear();
  tokenLruCreatedAt = Date.now();
}
