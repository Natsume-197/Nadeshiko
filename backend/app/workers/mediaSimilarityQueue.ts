import { logger } from '@config/log';
import { getOptionalPgBoss } from './pgBossClient';
import { MEDIA_SIMILARITY_QUEUE } from './queueNames';

export interface MediaSimilarityJobData {
  reason: 'reindex' | 'title-updated' | 'title-deleted';
  mediaIds: number[];
}

/** pg-boss measures these in seconds. A rebuild waits out a running `data:sync`, which holds the same lock, so the
 * retries spread over a few hours. */
export const MEDIA_SIMILARITY_QUEUE_OPTIONS = {
  retryLimit: 6,
  retryDelay: 300,
  retryBackoff: true,
  retryDelayMax: 3600,
  expireInSeconds: 3600,
  retentionSeconds: 86400,
};

/** An upload indexes a title's sentences in many batches of 100; one rebuild per window covers the whole upload. */
export const MEDIA_SIMILARITY_DEBOUNCE_SECONDS = 600;

/**
 * Ask the `jobs` role to rebuild similar titles after a title was added, reindexed, edited or deleted. The rebuild only
 * embeds titles whose text changed, so a reindex of a known title costs no model load. Never throws: a lost request
 * only delays the title's own similar titles until the next request or release, and the page falls back meanwhile.
 */
export async function requestSimilarityRebuild(
  reason: MediaSimilarityJobData['reason'],
  mediaIds: Iterable<number> = [],
): Promise<void> {
  const boss = getOptionalPgBoss();
  if (!boss) return;
  const data: MediaSimilarityJobData = { reason, mediaIds: [...new Set(mediaIds)] };
  try {
    await boss.sendDebounced(MEDIA_SIMILARITY_QUEUE, data, null, MEDIA_SIMILARITY_DEBOUNCE_SECONDS, 'all');
  } catch (error) {
    logger.warn({ err: error, ...data }, 'Could not request a similar-titles rebuild');
  }
}
