import { apiErrorStatus } from '~/utils/apiError';
import { stableCacheKey } from '~~/server/utils/cacheKey';

/** What the episode page reads of each episode; the rest of the API row stays out of the payload. */
export interface MediaEpisodeRow {
  episodeNumber: number;
  titleEn: string | null;
  titleRomaji: string | null;
  titleJa: string | null;
  lengthSeconds: number | null;
  segmentCount: number;
}

const PUBLIC_ID = /^[A-Za-z0-9_-]{1,32}$/;

// Every episode of one title for /media/<slug>/episodes, in one response: the API pages by 100.
const handler = defineEventHandler(async (event): Promise<MediaEpisodeRow[]> => {
  const publicId = getRouterParam(event, 'publicId');
  if (!publicId || !PUBLIC_ID.test(publicId)) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid media id' });
  }

  const sdk = useServerSdk(event);
  const rows: MediaEpisodeRow[] = [];
  try {
    for await (const episode of sdk.listEpisodes.paginate({ mediaPublicId: publicId, take: 100 })) {
      rows.push({
        episodeNumber: episode.episodeNumber,
        titleEn: episode.titleEn ?? null,
        titleRomaji: episode.titleRomaji ?? null,
        titleJa: episode.titleJa ?? null,
        lengthSeconds: episode.lengthSeconds ?? null,
        segmentCount: episode.segmentCount,
      });
    }
  } catch (error) {
    if (apiErrorStatus(error) === 404) throw createError({ statusCode: 404, statusMessage: 'Media Not Found' });
    throw error;
  }
  return rows;
});

// Same lifetime as media-by-slug, whose sentence count this page shows next to these rows.
export default defineCachedEventHandler(handler, {
  name: 'media-episodes',
  swr: true,
  maxAge: 300,
  getKey: (event) => stableCacheKey(getRouterParam(event, 'publicId') ?? ''),
});
