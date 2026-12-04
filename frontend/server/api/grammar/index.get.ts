import { getQuery, type H3Event, setResponseHeader } from 'h3';
import { stableCacheKey } from '~~/server/utils/cacheKey';
import { DICTIONARY_CACHE_SECONDS, dictionaryUnavailable } from '~~/server/utils/dictionaryRoute';
import { buildInternalBackendHeaders, internalBackendUrl } from '~~/server/utils/internalBackend';
import { logger } from '~~/server/utils/logger';

// The grammar index (task 57): one JLPT level's lessons by unit, with how many sentences each matches. Shared by every
// reader and crawler, so cached for a day like the kanji index; the list only changes with a grammar import.

const LEVELS = ['N5', 'N4', 'N3', 'N2', 'N1'] as const;
type Level = (typeof LEVELS)[number];

function level(event: H3Event): Level {
  const value = String(getQuery(event).level ?? '').toUpperCase();
  return (LEVELS as readonly string[]).includes(value) ? (value as Level) : 'N5';
}

const handler = defineEventHandler(async (event) => {
  const config = useRuntimeConfig();
  try {
    const answer = await $fetch(internalBackendUrl(config, '/v1/grammar'), {
      query: { level: level(event) },
      headers: buildInternalBackendHeaders(config),
      timeout: 5000,
    });
    setResponseHeader(event, 'cache-control', `public, max-age=${DICTIONARY_CACHE_SECONDS}`);
    return answer;
  } catch (error: unknown) {
    logger.warn({ err: error }, 'Grammar index lookup failed');
    throw dictionaryUnavailable(event, 'Grammar temporarily unavailable');
  }
});

export default defineCachedEventHandler(handler, {
  swr: true,
  // Development reads a fresh index on every request: points change while they are being written.
  maxAge: import.meta.dev ? 1 : DICTIONARY_CACHE_SECONDS,
  getKey: (event) => stableCacheKey('grammar-index', level(event)),
});
