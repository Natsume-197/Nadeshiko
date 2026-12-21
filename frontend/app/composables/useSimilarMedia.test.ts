import { afterEach, expect, test, vi } from 'vitest';
import { useSimilarMedia } from './useSimilarMedia';

// Runs the handler once, like Nuxt's useAsyncData, and records the key it was asked under.
function stubAsyncData() {
  const keys: string[] = [];
  vi.stubGlobal('useAsyncData', (key: () => string, handler: () => Promise<unknown>) => {
    keys.push(key());
    return handler();
  });
  return keys;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

test('shares one key per title and returns its items', async () => {
  const keys = stubAsyncData();
  const fetch = vi.fn(async () => ({ items: [{ publicId: 'sim-1' }] }));
  vi.stubGlobal('$fetch', fetch);

  await expect(useSimilarMedia(() => 'seed 1')).resolves.toEqual([{ publicId: 'sim-1' }]);
  expect(keys).toEqual(['media-similar-seed 1']);
  expect(fetch).toHaveBeenCalledWith('/api/media/similar/seed%201', { timeout: 3000 });
});

test('a failed or slow lookup returns null so the section asks again after mount', async () => {
  stubAsyncData();
  vi.stubGlobal(
    '$fetch',
    vi.fn(async () => {
      throw new Error('timeout');
    }),
  );

  await expect(useSimilarMedia(() => 'seed-1')).resolves.toBeNull();
});

test('no title, no request', async () => {
  stubAsyncData();
  const fetch = vi.fn();
  vi.stubGlobal('$fetch', fetch);

  await expect(useSimilarMedia(() => '')).resolves.toEqual([]);
  expect(fetch).not.toHaveBeenCalled();
});

test('an empty answer is an empty list', async () => {
  stubAsyncData();
  vi.stubGlobal(
    '$fetch',
    vi.fn(async () => null),
  );

  await expect(useSimilarMedia(() => 'seed-1')).resolves.toEqual([]);
});
