import { logger } from '@config/log';
import { getOptionalPgBoss } from './pgBossClient';
import { MEDIA_NAMES_QUEUE } from './queueNames';

/** One title (`mediaId`), or every title with new sentences (`changed`). */
export interface MediaNamesJobData {
  mediaId?: number;
  changed?: boolean;
}

/** pg-boss measures these in seconds. */
export const MEDIA_NAMES_QUEUE_OPTIONS = {
  retryLimit: 3,
  retryDelay: 300,
  retryBackoff: true,
  retryDelayMax: 3600,
  expireInSeconds: 3600,
  retentionSeconds: 86400,
};

/** An upload is parsed in many batches; one look at the title per window covers it all. */
export const MEDIA_NAMES_DEBOUNCE_SECONDS = 300;

/** Nightly (UTC, the web's pg-boss cron), before the stored figures that count words. */
export const MEDIA_NAMES_NIGHTLY_CRON = '30 7 * * *';

/** Ask the `jobs` role to look for these titles' names again (`mediaNames/refresh.ts`). Never throws: a lost request
 * leaves the new sentences with the names already known until the nightly pass. */
export async function requestMediaNamesRefresh(mediaIds: Iterable<number>): Promise<void> {
  const boss = getOptionalPgBoss();
  if (!boss) return;
  for (const mediaId of new Set(mediaIds)) {
    const data: MediaNamesJobData = { mediaId };
    try {
      await boss.sendDebounced(MEDIA_NAMES_QUEUE, data, null, MEDIA_NAMES_DEBOUNCE_SECONDS, `${mediaId}`);
    } catch (error) {
      logger.warn({ err: error, mediaId }, 'Could not request a refresh of a title’s names');
    }
  }
}
