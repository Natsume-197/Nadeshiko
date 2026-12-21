import { logger } from '@config/log';
import { getOptionalPgBoss } from './pgBossClient';
import { MEDIA_EPISODE_FIGURES_QUEUE } from './queueNames';

/** One title (`mediaId`), or every title (`all`). */
export interface EpisodeFiguresJobData {
  reason: 'reindex' | 'stale' | 'nightly';
  mediaId?: number;
  all?: boolean;
}

/** pg-boss measures these in seconds. */
export const EPISODE_FIGURES_QUEUE_OPTIONS = {
  retryLimit: 3,
  retryDelay: 300,
  retryBackoff: true,
  retryDelayMax: 3600,
  // The nightly pass covers every title's episode figures and stored figures in one job.
  expireInSeconds: 4 * 3600,
  retentionSeconds: 86400,
};

/** An upload indexes a title's sentences in many batches of 100; one refresh per window covers the whole upload. */
export const EPISODE_FIGURES_DEBOUNCE_SECONDS = 600;

/** Nightly, every title (UTC, the web's pg-boss cron): catches sentences removed one at a time. */
export const EPISODE_FIGURES_NIGHTLY_CRON = '0 8 * * *';

/**
 * Ask the `jobs` role to rebuild these titles' stored episode figures and other stored figures (`storedFigures.ts`). Never throws: a lost request leaves the stored
 * figures as they were until the nightly pass.
 */
export async function requestEpisodeFiguresRefresh(
  reason: Exclude<EpisodeFiguresJobData['reason'], 'nightly'>,
  mediaIds: Iterable<number>,
): Promise<void> {
  const boss = getOptionalPgBoss();
  if (!boss) return;
  for (const mediaId of new Set(mediaIds)) {
    const data: EpisodeFiguresJobData = { reason, mediaId };
    try {
      await boss.sendDebounced(MEDIA_EPISODE_FIGURES_QUEUE, data, null, EPISODE_FIGURES_DEBOUNCE_SECONDS, `${mediaId}`);
    } catch (error) {
      logger.warn({ err: error, ...data }, 'Could not request an episode figures refresh');
    }
  }
}
