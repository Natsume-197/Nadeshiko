import { beforeEach, expect, test, vi } from 'vitest';

const fetch = vi.fn();
const setResponseHeader = vi.fn();
vi.stubGlobal('defineEventHandler', (handler: unknown) => handler);
vi.stubGlobal('getRouterParam', () => 'SPZaYublW7Xu');
vi.stubGlobal('setResponseHeader', setResponseHeader);
vi.stubGlobal('$fetch', fetch);
const handler = (await import('./[publicId].get')).default;

beforeEach(() => {
  fetch.mockReset();
  setResponseHeader.mockReset();
});

test('combines episode lengths and indexed figures without sending the full episodes', async () => {
  fetch.mockResolvedValueOnce([{ episodeNumber: 1, lengthSeconds: 3600 }, { episodeNumber: 2 }]);
  fetch.mockResolvedValueOnce([
    { episode: 1, segments: 5, words: 10, durationMs: 1000, charsPerMinute: 300, estimates: { k5000: 70 } },
    { episode: 2, segments: 10, words: 20, durationMs: 60000, charsPerMinute: 384, estimates: { k5000: 90 } },
  ]);
  expect(await handler({} as never)).toEqual({
    episodeCount: 2,
    durationMs: 3660000,
    speed: 342,
    words: 30,
  });
  expect(setResponseHeader).toHaveBeenCalledWith(expect.anything(), 'Cache-Control', 'public, max-age=300');
});

test('keeps the recorded length if indexed figures are unavailable and marks no-store', async () => {
  fetch.mockResolvedValueOnce([{ episodeNumber: 1, lengthSeconds: 3600 }]);
  fetch.mockRejectedValueOnce(new Error('offline'));
  expect(await handler({} as never)).toMatchObject({ episodeCount: 1, durationMs: 3600000 });
  expect(setResponseHeader).toHaveBeenCalledWith(expect.anything(), 'Cache-Control', 'no-store');
});

test('marks summary as no-store when episode stats are still untokenized (words === 0)', async () => {
  fetch.mockResolvedValueOnce([{ episodeNumber: 1, segmentCount: 100, lengthSeconds: null }]);
  fetch.mockResolvedValueOnce([
    { episode: 1, segments: 100, words: 0, durationMs: 536827, charsPerMinute: 419, estimates: { k5000: 0 } },
  ]);
  expect(await handler({} as never)).toMatchObject({ episodeCount: 1, durationMs: 536827, words: 0, speed: 419 });
  expect(setResponseHeader).toHaveBeenCalledWith(expect.anything(), 'Cache-Control', 'no-store');
});
