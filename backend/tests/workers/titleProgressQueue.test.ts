import { afterEach, describe, expect, it, vi } from 'vitest';
import { logger } from '@config/log';
import { setBossInstance } from '@app/workers/pgBossClient';
import { TITLE_PROGRESS_QUEUE } from '@app/workers/queueNames';
import { requestTitleProgress, TITLE_PROGRESS_DEBOUNCE_SECONDS } from '@app/workers/titleProgressQueue';

afterEach(() => {
  setBossInstance(null as never);
  vi.restoreAllMocks();
});

describe('requestTitleProgress', () => {
  it('asks once for the same titles, and at once for others', async () => {
    const sendDebounced = vi.fn(async () => 'job-1');
    setBossInstance({ sendDebounced } as never);
    await requestTitleProgress(7, [3, 1]);
    await requestTitleProgress(7, [1, 3]);
    await requestTitleProgress(7, [5]);
    await requestTitleProgress(7, []);
    const asked = [
      TITLE_PROGRESS_QUEUE,
      { userId: 7, mediaIds: [1, 3] },
      null,
      TITLE_PROGRESS_DEBOUNCE_SECONDS,
      '7:1,3',
    ];
    expect(sendDebounced.mock.calls).toEqual([
      asked,
      asked,
      [TITLE_PROGRESS_QUEUE, { userId: 7, mediaIds: [5] }, null, TITLE_PROGRESS_DEBOUNCE_SECONDS, '7:5'],
    ]);
  });

  it('never fails for whoever is only reading', async () => {
    await expect(requestTitleProgress(7, [1])).resolves.toBeUndefined();
    setBossInstance({ sendDebounced: vi.fn().mockRejectedValue(new Error('db down')) } as never);
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    await expect(requestTitleProgress(7, [1])).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledOnce();
  });
});
