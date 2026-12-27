import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { bringClips, clipUrl, dropClips } from './clipsAhead';

const url = (n: number) => `https://cdn.test/${n}.mp3`;
const online = { onLine: true };
let listeners: Array<() => void> = [];
const { navigator, window } = globalThis;

beforeEach(() => {
  let made = 0;
  online.onLine = true;
  listeners = [];
  vi.stubGlobal('navigator', online);
  vi.stubGlobal('window', { addEventListener: (_: string, listener: () => void) => listeners.push(listener) });
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:${++made}`);
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
});
afterEach(() => {
  dropClips();
  vi.restoreAllMocks();
  Object.assign(globalThis, { navigator, window });
});

it('has the clips of a list at hand, and lets go of them with it', async () => {
  const fetched = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('clip'));
  await bringClips([1, 2, 1].map(url));

  expect(fetched).toHaveBeenCalledTimes(2);
  expect([1, 2, 3].map((n) => clipUrl(url(n)))).toEqual(['blob:1', 'blob:2', url(3)]);

  // The same list from another word, and then another list.
  await bringClips([2, 1].map(url));
  expect(fetched).toHaveBeenCalledTimes(2);
  await bringClips([url(2)]);
  expect(URL.revokeObjectURL).toHaveBeenCalledExactlyOnceWith('blob:1');
  expect([1, 2].map((n) => clipUrl(url(n)))).toEqual([url(1), 'blob:2']);
});

it('does without a clip that is not there', async () => {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (address) =>
    address === url(1) ? new Response('', { status: 404 }) : new Response('clip'),
  );
  await bringClips([1, 2].map(url));

  expect([1, 2].map((n) => clipUrl(url(n)))).toEqual([url(1), 'blob:1']);
});

it('goes on where it was when the connection comes back', async () => {
  const fetched = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
    if (online.onLine) return new Response('clip');
    throw new TypeError('Failed to fetch');
  });
  online.onLine = false;
  const all = bringClips([1, 2, 3, 4, 5, 6].map(url));
  await vi.waitFor(() => expect(listeners).toHaveLength(4));

  online.onLine = true;
  for (const listener of listeners) listener();
  await all;

  expect([1, 2, 3, 4, 5, 6].every((n) => clipUrl(url(n)).startsWith('blob:'))).toBe(true);
  expect(fetched.mock.calls.length).toBeLessThan(20);
});

it('stops bringing a list that was closed', async () => {
  let answer = () => {};
  vi.spyOn(globalThis, 'fetch').mockImplementation(
    () => new Promise((resolve) => (answer = () => resolve(new Response('clip')))),
  );
  const all = bringClips([url(1)]);
  dropClips();
  answer();
  await all;

  expect(clipUrl(url(1))).toBe(url(1));
  expect(URL.createObjectURL).not.toHaveBeenCalled();
});
