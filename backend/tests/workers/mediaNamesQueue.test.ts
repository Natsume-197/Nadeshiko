import { afterEach, describe, expect, it, vi } from 'vitest';
import { logger } from '@config/log';
import { MEDIA_NAMES_DEBOUNCE_SECONDS, requestMediaNamesRefresh } from '@app/workers/mediaNamesQueue';
import { setBossInstance } from '@app/workers/pgBossClient';
import { MEDIA_NAMES_QUEUE } from '@app/workers/queueNames';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('requestMediaNamesRefresh', () => {
  it('does nothing where pg-boss is not running, as in a CLI script', async () => {
    setBossInstance(null as never);
    await expect(requestMediaNamesRefresh([1])).resolves.toBeUndefined();
  });

  it('sends one debounced job per title, so an upload’s many batches make one look at each', async () => {
    const sendDebounced = vi.fn(async () => 'job-1');
    setBossInstance({ sendDebounced } as never);

    await requestMediaNamesRefresh([3, 3, 5]);

    expect(sendDebounced.mock.calls).toEqual([
      [MEDIA_NAMES_QUEUE, { mediaId: 3 }, null, MEDIA_NAMES_DEBOUNCE_SECONDS, '3'],
      [MEDIA_NAMES_QUEUE, { mediaId: 5 }, null, MEDIA_NAMES_DEBOUNCE_SECONDS, '5'],
    ]);
  });

  it('logs and carries on with the other titles when the queue cannot take one', async () => {
    const sendDebounced = vi.fn().mockRejectedValueOnce(new Error('db down')).mockResolvedValueOnce('job-2');
    setBossInstance({ sendDebounced } as never);
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);

    await expect(requestMediaNamesRefresh([8, 9])).resolves.toBeUndefined();

    expect(sendDebounced).toHaveBeenCalledTimes(2);
    expect(warn).toHaveBeenCalledWith(expect.objectContaining({ mediaId: 8 }), expect.any(String));
  });
});
