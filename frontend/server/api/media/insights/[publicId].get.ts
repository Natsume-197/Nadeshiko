import { getRouterParam, getQuery } from 'h3';
import { stableCacheKey } from '~~/server/utils/cacheKey';
import { buildInternalBackendHeaders, internalBackendUrl } from '~~/server/utils/internalBackend';

export interface TitleInsights {
  episodes: {
    episode: number;
    fresh: number;
    repeated: number;
    understood: number;
    one: number;
    more: number;
    difficulty: number | null;
    peak: number | null;
    wpm: number | null;
  }[];
  sampleSize: number;
  sampled: boolean;
  coverage: { words: number; pct: number }[];
  goals: { target: number; words: number }[];
  difficulty: { lexical: boolean; mean: number | null; bands: number[] };
  curve: { words: number; readable: number; byFrequency: number }[];
}

export interface EpisodeMinutes {
  minutes: { minute: number; counts: number[]; clips: string[] }[];
}
// The shared cache only holds the fixed reference vocabulary, never a reader's profile.
export default defineCachedEventHandler(
  async (event): Promise<TitleInsights | EpisodeMinutes> => {
    const publicId = getRouterParam(event, 'publicId') ?? '';
    if (!/^[A-Za-z0-9_-]{12}$/.test(publicId))
      throw createError({ statusCode: 400, statusMessage: 'Invalid media id' });
    const episode = getQuery(event).episode;
    if (episode !== undefined && (typeof episode !== 'string' || !/^\d{1,7}$/.test(episode)))
      throw createError({ statusCode: 400, statusMessage: 'Invalid episode' });
    const config = useRuntimeConfig();
    return $fetch<TitleInsights | EpisodeMinutes>(
      internalBackendUrl(config, `/v1/media/${publicId}/reference-insights`),
      {
        query: episode === undefined ? undefined : { episode },
        headers: buildInternalBackendHeaders(config),
        timeout: 30000,
      },
    );
  },
  {
    name: 'media-reference-insights-v4',
    swr: true,
    maxAge: 3600,
    getKey: (event) => stableCacheKey(JSON.stringify([getRouterParam(event, 'publicId'), getQuery(event).episode])),
  },
);
