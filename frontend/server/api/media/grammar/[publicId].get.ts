import { getRouterParam } from 'h3';
import { stableCacheKey } from '~~/server/utils/cacheKey';
import { buildInternalBackendHeaders, internalBackendUrl } from '~~/server/utils/internalBackend';

export interface MediaGrammarCounts {
  uniqueKanji?: number;
  sentences: number;
  counts: { slug: string; count: number }[];
}

export default defineCachedEventHandler(
  async (event): Promise<MediaGrammarCounts> => {
    const id = getRouterParam(event, 'publicId') ?? '';
    if (!/^[A-Za-z0-9_-]{12}$/.test(id)) throw createError({ statusCode: 400, statusMessage: 'Invalid media id' });
    const config = useRuntimeConfig();
    return $fetch<MediaGrammarCounts>(internalBackendUrl(config, `/v1/media/${id}/grammar-insights`), {
      headers: buildInternalBackendHeaders(config),
      timeout: 8000,
    });
  },
  {
    name: 'media-grammar-v2',
    maxAge: 3600,
    swr: true,
    getKey: (event) => stableCacheKey(getRouterParam(event, 'publicId') ?? ''),
  },
);
