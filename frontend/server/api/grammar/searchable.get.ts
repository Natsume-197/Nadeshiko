import { setResponseHeader } from 'h3';
import { stableCacheKey } from '~~/server/utils/cacheKey';
import { DICTIONARY_CACHE_SECONDS, dictionaryUnavailable } from '~~/server/utils/dictionaryRoute';
import { searchableGrammarPoints } from '~~/server/utils/grammarDirectory';
import { logger } from '~~/server/utils/logger';

/**
 * Searchable grammar points across every active JLPT level, cached for a day. Loaded lazily by the search bar
 * popover when a reader opens the grammar filter or arrives on a `?grammar=` URL.
 */
const handler = defineEventHandler(async (event) => {
  try {
    const points = await searchableGrammarPoints();
    setResponseHeader(event, 'cache-control', `public, max-age=${DICTIONARY_CACHE_SECONDS}`);
    return { points };
  } catch (error: unknown) {
    logger.warn({ err: error }, 'Searchable grammar catalog lookup failed');
    throw dictionaryUnavailable(event, 'Grammar temporarily unavailable');
  }
});

export default defineCachedEventHandler(handler, {
  swr: true,
  maxAge: import.meta.dev ? 1 : DICTIONARY_CACHE_SECONDS,
  getKey: () => stableCacheKey('grammar-searchable-route'),
});
