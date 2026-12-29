import type { estypes } from '@elastic/elasticsearch';
import { AppDataSource } from '@config/database';

/** The titles a reader has watched, from their linked AniList or MAL, and what their spoiler guard keeps out of
 * searches. Shared by Leech Rescue and study cards. */
export interface WatchedMediaContext {
  watchedMediaIds: Set<number>;
  watchedInclude: Array<{ mediaId: number; mediaPublicId: string; maxEpisode?: number }>;
  spoilerMustNot: estypes.QueryDslQueryContainer[];
  spoilerGuardEnabled: boolean;
  signature: string;
}

export async function loadWatchedMediaContext(userId: number): Promise<WatchedMediaContext> {
  const [progressRows, connRows] = await Promise.all([
    AppDataSource.query(
      `SELECT media_id, status, progress
         FROM "UserMediaProgress"
        WHERE user_id = $1
          AND media_id IS NOT NULL
          AND status IN ('COMPLETED', 'WATCHING', 'PAUSED', 'DROPPED')`,
      [userId],
    ) as Promise<Array<{ media_id: number; status: string; progress: number }>>,
    AppDataSource.query(`SELECT spoiler_guard_enabled FROM "TrackerConnection" WHERE user_id = $1`, [
      userId,
    ]) as Promise<Array<{ spoiler_guard_enabled: boolean }>>,
  ]);

  const spoilerGuardEnabled = connRows.some((r) => r.spoiler_guard_enabled === true);
  const watchedMediaIds = new Set<number>();
  const watchedInclude: Array<{ mediaId: number; mediaPublicId: string; maxEpisode?: number }> = [];
  const spoilerMustNot: estypes.QueryDslQueryContainer[] = [];
  const sigParts: string[] = [spoilerGuardEnabled ? 'sg1' : 'sg0'];

  // Deduplicate by media_id, preferring COMPLETED or highest progress when a user linked both AniList and MAL.
  const bestByMedia = new Map<number, { status: string; progress: number }>();
  for (const row of progressRows) {
    const mediaId = Number(row.media_id);
    if (!Number.isFinite(mediaId) || mediaId <= 0) continue;
    const progress = Math.max(0, Number(row.progress ?? 0));
    const prev = bestByMedia.get(mediaId);
    if (!prev || row.status === 'COMPLETED' || (prev.status !== 'COMPLETED' && progress > prev.progress)) {
      bestByMedia.set(mediaId, { status: row.status, progress });
    }
  }

  for (const [mediaId, info] of [...bestByMedia.entries()].sort((a, b) => a[0] - b[0])) {
    watchedMediaIds.add(mediaId);
    if (spoilerGuardEnabled && info.status === 'WATCHING') {
      if (info.progress > 0) {
        watchedInclude.push({ mediaId, mediaPublicId: String(mediaId), maxEpisode: info.progress });
        spoilerMustNot.push({
          bool: {
            must: [{ term: { mediaId } }, { range: { episode: { gt: info.progress } } }],
          },
        });
      } else {
        // 0 episodes watched: exclude the entire title from spoilers.
        spoilerMustNot.push({ term: { mediaId } });
      }
      sigParts.push(`${mediaId}:w${info.progress}`);
    } else {
      watchedInclude.push({ mediaId, mediaPublicId: String(mediaId) });
      sigParts.push(`${mediaId}:c`);
    }
  }

  return {
    watchedMediaIds,
    watchedInclude,
    spoilerMustNot,
    spoilerGuardEnabled,
    signature: sigParts.join(','),
  };
}
