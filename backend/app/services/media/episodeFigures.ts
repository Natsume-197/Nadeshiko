import type { DataSource } from 'typeorm';
import { logger } from '@config/log';
import { episodeOverviews, topWordIds, type EpisodeOverview } from './episodePrep';

/**
 * Every episode's figures (`episodeOverviews`), stored per title in `MediaEpisodeFigures` so the title page reads them
 * instead of running one heavy Elasticsearch aggregation per visit. They are the same for every reader and only change
 * when the title's sentences or the word frequency list change:
 *
 * - `data:sync` fills titles that have none or were built against another frequency list (`episode_figures`);
 * - the `jobs` role refreshes a title after its sentences are indexed, and every title nightly, which also catches
 *   sentences removed one at a time;
 * - a title read before any of these ran is built on that read and stored.
 */

/** Bump when `episodeOverviews` changes what it answers, so every stored row is built again. */
export const EPISODE_FIGURES_VERSION = 1;

/** Pause between titles in a full pass, so it never holds Elasticsearch away from searches for long. */
const PASS_PAUSE_MS = 200;

export interface StoredEpisodeFigures {
  episodes: EpisodeOverview[];
  /** False when they were built from another frequency list or version: still right to show, due for a refresh. */
  current: boolean;
}

/** What a stored row must carry to be current. */
export async function episodeFiguresKey(dataSource: DataSource): Promise<string> {
  const { key } = await topWordIds(dataSource);
  return `v${EPISODE_FIGURES_VERSION}:${key}`;
}

export async function readEpisodeFigures(
  dataSource: DataSource,
  mediaId: number,
): Promise<StoredEpisodeFigures | null> {
  const [row]: Array<{ episodes: EpisodeOverview[]; figures_key: string }> = await dataSource.query(
    'SELECT episodes, figures_key FROM "MediaEpisodeFigures" WHERE media_id = $1',
    [mediaId],
  );
  if (!row) return null;
  return { episodes: row.episodes, current: row.figures_key === (await episodeFiguresKey(dataSource)) };
}

/** Build one title's figures from the index and store them. A title deleted meanwhile is skipped. */
export async function refreshEpisodeFigures(dataSource: DataSource, mediaId: number): Promise<EpisodeOverview[]> {
  const key = await episodeFiguresKey(dataSource);
  const episodes = await episodeOverviews(dataSource, mediaId);
  await dataSource.query(
    `INSERT INTO "MediaEpisodeFigures" (media_id, episodes, figures_key, computed_at)
     SELECT $1, $2::jsonb, $3, now() WHERE EXISTS (SELECT 1 FROM "Media" WHERE id = $1)
     ON CONFLICT (media_id) DO UPDATE
       SET episodes = excluded.episodes, figures_key = excluded.figures_key, computed_at = excluded.computed_at`,
    [mediaId, JSON.stringify(episodes), key],
  );
  return episodes;
}

/** Titles with no stored figures, or figures built against another frequency list or version. */
export async function pendingEpisodeFigures(dataSource: DataSource): Promise<number[]> {
  const key = await episodeFiguresKey(dataSource);
  const rows: Array<{ id: number }> = await dataSource.query(
    `SELECT m.id FROM "Media" m
     LEFT JOIN "MediaEpisodeFigures" f ON f.media_id = m.id
     WHERE f.media_id IS NULL OR f.figures_key <> $1
     ORDER BY m.id`,
    [key],
  );
  return rows.map((row) => Number(row.id));
}

/** Refresh every title, or only the pending ones, one at a time. A title that fails is logged and left for the next
 * pass; the count of failures is returned. */
export async function refreshAllEpisodeFigures(
  dataSource: DataSource,
  { onlyPending = false, pauseMs = PASS_PAUSE_MS }: { onlyPending?: boolean; pauseMs?: number } = {},
): Promise<{ refreshed: number; failed: number }> {
  const ids = onlyPending
    ? await pendingEpisodeFigures(dataSource)
    : ((await dataSource.query('SELECT id FROM "Media" ORDER BY id')) as Array<{ id: number }>).map((row) =>
        Number(row.id),
      );
  let refreshed = 0;
  let failed = 0;
  for (const [index, mediaId] of ids.entries()) {
    if (index > 0 && pauseMs > 0) await new Promise((resolve) => setTimeout(resolve, pauseMs));
    try {
      await refreshEpisodeFigures(dataSource, mediaId);
      refreshed++;
    } catch (error) {
      failed++;
      logger.warn({ err: error, mediaId }, 'Could not refresh episode figures');
    }
  }
  return { refreshed, failed };
}
