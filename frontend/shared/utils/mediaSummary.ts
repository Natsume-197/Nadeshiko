import type { MediaEpisodeRow } from '~~/server/api/media/episodes/[publicId].get';
import type { EpisodeStats } from '~~/server/api/media/episode-stats/[publicId].get';

export function mediaSummary(rows: readonly MediaEpisodeRow[], figures: readonly EpisodeStats[]) {
  const durations = new Map(figures.map((entry) => [entry.episode, entry.durationMs]));
  const durationMs = rows.length
    ? rows.reduce(
        (sum, row) => sum + (row.lengthSeconds ? row.lengthSeconds * 1000 : (durations.get(row.episodeNumber) ?? 0)),
        0,
      )
    : figures.reduce((sum, entry) => sum + entry.durationMs, 0);
  return {
    episodeCount: rows.length,
    durationMs,
    words: figures.reduce((sum, entry) => sum + entry.words, 0),
    speed: figures.length
      ? Math.round(figures.reduce((sum, entry) => sum + entry.charsPerMinute, 0) / figures.length)
      : 0,
  };
}

export type MediaSummaryFigures = ReturnType<typeof mediaSummary>;
