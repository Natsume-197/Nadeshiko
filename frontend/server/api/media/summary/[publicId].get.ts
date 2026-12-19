import { mediaSummary } from '#shared/utils/mediaSummary';
import type { MediaEpisodeRow } from '../episodes/[publicId].get';
import type { EpisodeStats } from '../episode-stats/[publicId].get';

// Reuse the two cached title lookups without shipping episode lists or thumbnails to the catalog.
export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'publicId') ?? '';
  if (!/^[A-Za-z0-9_-]{12}$/.test(id)) throw createError({ statusCode: 400, statusMessage: 'Invalid media id' });
  const [rows, stats] = await Promise.all([
    $fetch<MediaEpisodeRow[]>(`/api/media/episodes/${id}`).catch(() => []),
    $fetch<EpisodeStats[]>(`/api/media/episode-stats/${id}`).catch(() => []),
  ]);
  if (!rows.length && !stats.length) throw createError({ statusCode: 503, statusMessage: 'Media figures unavailable' });
  if (rows.length && stats.length) setResponseHeader(event, 'Cache-Control', 'public, max-age=300');
  return mediaSummary(rows, stats);
});
