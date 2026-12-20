import { getRouterParam } from 'h3';
import { stableCacheKey } from '~~/server/utils/cacheKey';
import { buildInternalBackendHeaders, internalBackendUrl } from '~~/server/utils/internalBackend';

export type SimilarMediaReason =
  'similar_content' | 'similar_vocabulary' | 'shared_genres' | 'same_studio' | 'readers_also_liked';

export interface SimilarMediaItem {
  publicId: string;
  slug: string;
  nameEn: string;
  nameRomaji: string;
  nameJa: string;
  category: 'ANIME' | 'JDRAMA' | 'YOUTUBE' | 'AUDIOBOOK';
  airingFormat: string;
  seasonYear: number;
  segmentCount: number;
  episodeCount: number;
  studio: string | null;
  genres: string[];
  coverUrl: string;
  score: number;
  reason: SimilarMediaReason;
}

export interface SimilarMediaResponse {
  items: SimilarMediaItem[];
}

export default defineCachedEventHandler(
  async (event): Promise<SimilarMediaResponse> => {
    const id = getRouterParam(event, 'publicId') ?? '';
    if (!/^[A-Za-z0-9_-]{12}$/.test(id)) throw createError({ statusCode: 400, statusMessage: 'Invalid media id' });
    const config = useRuntimeConfig();
    return $fetch<SimilarMediaResponse>(internalBackendUrl(config, `/v1/media/${id}/similar`), {
      headers: buildInternalBackendHeaders(config),
      timeout: 8000,
    });
  },
  {
    name: 'media-similar-v1',
    maxAge: 3600,
    swr: true,
    shouldBypassCache: () => import.meta.dev,
    getKey: (event) => stableCacheKey(getRouterParam(event, 'publicId') ?? ''),
  },
);
