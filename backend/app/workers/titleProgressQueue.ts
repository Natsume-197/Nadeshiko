import { logger } from '@config/log';
import { getOptionalPgBoss } from './pgBossClient';
import { TITLE_PROGRESS_QUEUE } from './queueNames';

/** Titles to count for a reader (`app/services/media/titleProgress.ts`). */
export interface TitleProgressJobData {
  userId: number;
  mediaIds: number[];
}

/** pg-boss measures these in seconds. */
export const TITLE_PROGRESS_QUEUE_OPTIONS = {
  retryLimit: 2,
  retryDelay: 60,
  retryBackoff: true,
  expireInSeconds: 600,
  retentionSeconds: 86400,
};

/** The words of somebody who is studying change every few minutes. */
export const TITLE_PROGRESS_DEBOUNCE_SECONDS = 900;

/**
 * Asks the `jobs` role to count them. The first request goes at once, and the ones for the same titles in the next
 * quarter of an hour are one more. Never throws: what is stored goes on being shown.
 */
export async function requestTitleProgress(userId: number, mediaIds: readonly number[]): Promise<void> {
  const boss = getOptionalPgBoss();
  if (!boss || mediaIds.length === 0) return;
  const data: TitleProgressJobData = { userId, mediaIds: [...mediaIds].sort((a, b) => a - b) };
  const key = `${userId}:${data.mediaIds.join(',')}`;
  try {
    await boss.sendDebounced(TITLE_PROGRESS_QUEUE, data, null, TITLE_PROGRESS_DEBOUNCE_SECONDS, key);
  } catch (error) {
    logger.warn({ err: error, userId }, 'Could not request the progress of a reader’s titles');
  }
}
