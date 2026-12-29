import type { MediaEpisodeRow } from '../api/media/episodes/[publicId].get';
import type { EpisodeStats } from '../api/media/episode-stats/[publicId].get';

/** True when an episode-stats snapshot is safe to cache for an hour: at least one episode is indexed, and every
 * non-empty episode already has tokenized words. During ingestion, ES indexes a batch before async token parsing
 * populates `wordIds`, which would otherwise freeze `words: 0` and partial episode lists in Nitro's cache. */
export function isCacheableEpisodeStats(episodes: readonly Pick<EpisodeStats, 'segments' | 'words'>[]): boolean {
  return episodes.length > 0 && episodes.every((ep) => ep.segments === 0 || ep.words > 0);
}

/** Compact version stamp derived from the 5-minute episode list so new batches or episodes roll the stats key over. */
export function episodeListStamp(rows: readonly Pick<MediaEpisodeRow, 'segmentCount'>[]): string {
  const segments = rows.reduce((sum, row) => sum + row.segmentCount, 0);
  return `${rows.length}:${segments}`;
}
