import { createError, getRouterParam, type H3Event, setResponseHeader } from 'h3';
import { stableCacheKey } from '~~/server/utils/cacheKey';
import { DICTIONARY_CACHE_SECONDS, dictionaryUnavailable } from '~~/server/utils/dictionaryRoute';
import { buildInternalBackendHeaders, internalBackendUrl } from '~~/server/utils/internalBackend';
import { logger } from '~~/server/utils/logger';

// One grammar lesson (task 57): its text and the real sentences the backend chose for it (one per structure row and
// usage example, plus scenes), already in the sentence page's shape. Cached for a day like the kanji page; the choice
// only changes with a grammar import or tag.

function slug(event: H3Event): string | null {
  const value = getRouterParam(event, 'slug');
  return value && /^[a-z0-9-]{1,64}$/.test(value) ? value : null;
}

const handler = defineEventHandler(async (event) => {
  const point = slug(event);
  if (!point) throw createError({ statusCode: 404, statusMessage: 'Grammar point not found' });
  const config = useRuntimeConfig();
  try {
    const answer = await $fetch(internalBackendUrl(config, `/v1/grammar/${point}`), {
      headers: buildInternalBackendHeaders(config),
      timeout: 8000,
    });
    setResponseHeader(event, 'cache-control', `public, max-age=${DICTIONARY_CACHE_SECONDS}`);
    return answer;
  } catch (error: unknown) {
    if ((error as { statusCode?: number })?.statusCode === 404) {
      throw createError({ statusCode: 404, statusMessage: 'Grammar point not found' });
    }
    logger.warn({ slug: point, err: error }, 'Grammar lesson lookup failed');
    throw dictionaryUnavailable(event, 'Grammar temporarily unavailable');
  }
});

export default defineCachedEventHandler(handler, {
  swr: true,
  maxAge: import.meta.dev ? 1 : DICTIONARY_CACHE_SECONDS,
  getKey: (event) => stableCacheKey('grammar-lesson', slug(event) ?? 'invalid'),
});
