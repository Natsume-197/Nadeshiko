import { expect, test, vi } from 'vitest';

const fetch = vi.fn();
vi.stubGlobal('defineEventHandler', (handler: unknown) => handler);
vi.stubGlobal('getRouterParam', () => 'SPZaYublW7Xu');
vi.stubGlobal('setResponseHeader', vi.fn());
vi.stubGlobal('$fetch', fetch);
const handler = (await import('./[publicId].get')).default;

test('combines episode lengths and indexed figures without sending the full episodes', async () => {
  fetch.mockResolvedValueOnce([{ episodeNumber: 1, lengthSeconds: 3600 }, { episodeNumber: 2 }]);
  fetch.mockResolvedValueOnce([
    { episode: 1, words: 10, durationMs: 1000, charsPerMinute: 300, estimates: { k5000: 70 } },
    { episode: 2, words: 20, durationMs: 60000, charsPerMinute: 384, estimates: { k5000: 90 } },
  ]);
  expect(await handler({} as never)).toEqual({
    episodeCount: 2,
    durationMs: 3660000,
    speed: 342,
    words: 30,
  });
});

test('keeps the recorded length if indexed figures are unavailable', async () => {
  fetch.mockResolvedValueOnce([{ episodeNumber: 1, lengthSeconds: 3600 }]);
  fetch.mockRejectedValueOnce(new Error('offline'));
  expect(await handler({} as never)).toMatchObject({ episodeCount: 1, durationMs: 3600000 });
});
