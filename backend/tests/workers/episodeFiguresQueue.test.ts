import { afterEach, describe, expect, it, vi } from 'vitest';
import { logger } from '@config/log';
import { EPISODE_FIGURES_DEBOUNCE_SECONDS, requestEpisodeFiguresRefresh } from '@app/workers/episodeFiguresQueue';
import { setBossInstance } from '@app/workers/pgBossClient';
import { MEDIA_EPISODE_FIGURES_QUEUE } from '@app/workers/queueNames';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('requestEpisodeFiguresRefresh', () => {
  it('does nothing where pg-boss is not running, as in a CLI script', async () => {
    setBossInstance(null as never);
    await expect(requestEpisodeFiguresRefresh('reindex', [1])).resolves.toBeUndefined();
  });

  it('sends one debounced job per title, so an upload’s many batches make one refresh of each', async () => {
    const sendDebounced = vi.fn(async () => 'job-1');
    setBossInstance({ sendDebounced } as never);

    await requestEpisodeFiguresRefresh('reindex', [3, 3, 5]);

    expect(sendDebounced).toHaveBeenCalledTimes(2);
    expect(sendDebounced).toHaveBeenCalledWith(
      MEDIA_EPISODE_FIGURES_QUEUE,
      { reason: 'reindex', mediaId: 3 },
      null,
      EPISODE_FIGURES_DEBOUNCE_SECONDS,
      '3',
    );
    expect(sendDebounced).toHaveBeenCalledWith(
      MEDIA_EPISODE_FIGURES_QUEUE,
      { reason: 'reindex', mediaId: 5 },
      null,
      EPISODE_FIGURES_DEBOUNCE_SECONDS,
      '5',
    );
  });

  it('logs and carries on with the other titles when the queue cannot take one', async () => {
    const sendDebounced = vi
      .fn()
      .mockRejectedValueOnce(new Error('db down'))
      .mockResolvedValueOnce('job-2');
    setBossInstance({ sendDebounced } as never);
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);

    await expect(requestEpisodeFiguresRefresh('stale', [8, 9])).resolves.toBeUndefined();

    expect(sendDebounced).toHaveBeenCalledTimes(2);
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ reason: 'stale', mediaId: 8 }),
      'Could not request an episode figures refresh',
    );
  });
});
