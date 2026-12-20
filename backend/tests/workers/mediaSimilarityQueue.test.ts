import { afterEach, describe, expect, it, vi } from 'vitest';
import { logger } from '@config/log';
import { MEDIA_SIMILARITY_DEBOUNCE_SECONDS, requestSimilarityRebuild } from '@app/workers/mediaSimilarityQueue';
import { setBossInstance } from '@app/workers/pgBossClient';
import { MEDIA_SIMILARITY_QUEUE } from '@app/workers/queueNames';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('requestSimilarityRebuild', () => {
  it('does nothing where pg-boss is not running, as in a CLI script', async () => {
    await expect(requestSimilarityRebuild('reindex', [1])).resolves.toBeUndefined();
  });

  it('sends one debounced job for every title, so an upload’s many batches make one rebuild', async () => {
    const sendDebounced = vi.fn(async () => 'job-1');
    setBossInstance({ sendDebounced } as never);

    await requestSimilarityRebuild('reindex', [3, 3, 5]);

    expect(sendDebounced).toHaveBeenCalledWith(
      MEDIA_SIMILARITY_QUEUE,
      { reason: 'reindex', mediaIds: [3, 5] },
      null,
      MEDIA_SIMILARITY_DEBOUNCE_SECONDS,
      'all',
    );
  });

  it('logs and carries on when the queue cannot take the job', async () => {
    setBossInstance({ sendDebounced: vi.fn(async () => Promise.reject(new Error('db down'))) } as never);
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);

    await expect(requestSimilarityRebuild('title-deleted', [8])).resolves.toBeUndefined();

    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ reason: 'title-deleted', mediaIds: [8] }),
      'Could not request a similar-titles rebuild',
    );
  });
});
