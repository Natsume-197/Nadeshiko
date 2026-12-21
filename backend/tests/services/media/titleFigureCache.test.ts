import { afterEach, expect, test, vi } from 'vitest';
import { TitleFigureCache } from '@app/services/media/titleFigureCache';

afterEach(() => {
  vi.restoreAllMocks();
});

function cache(budget = 100, ttlMs = 1000) {
  return new TitleFigureCache<{ bytes: number; label: string }>(budget, ttlMs, (value) => value.bytes);
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

test('concurrent misses share one load', async () => {
  const figures = cache();
  const pending = deferred<{ bytes: number; label: string }>();
  const load = vi.fn(() => pending.promise);
  const first = figures.get(1, 'title', load);
  const second = figures.get(1, 'title', load);
  pending.resolve({ bytes: 10, label: 'a' });
  expect(await first).toBe(await second);
  expect(load).toHaveBeenCalledTimes(1);
});

test('does not keep a failed load', async () => {
  const figures = cache();
  await expect(figures.get(1, 'title', () => Promise.reject(new Error('busy')))).rejects.toThrow('busy');
  const load = vi.fn(async () => ({ bytes: 10, label: 'a' }));
  await figures.get(1, 'title', load);
  expect(load).toHaveBeenCalledTimes(1);
});

test('does not keep a load that started before its title changed', async () => {
  const figures = cache();
  const stale = deferred<{ bytes: number; label: string }>();
  const before = figures.get(1, 'title', () => stale.promise);
  figures.invalidate(1);
  const after = figures.get(1, 'title', async () => ({ bytes: 10, label: 'new' }));
  stale.resolve({ bytes: 10, label: 'old' });
  expect((await before).label).toBe('old');
  expect((await after).label).toBe('new');
  expect((await figures.get(1, 'title', async () => ({ bytes: 10, label: 'unused' }))).label).toBe('new');
});

test('forgets only the title that changed', async () => {
  const figures = cache();
  await figures.get(1, 'title', async () => ({ bytes: 10, label: 'one' }));
  await figures.get(2, 'title', async () => ({ bytes: 10, label: 'two' }));
  figures.invalidate(1);
  const reload = vi.fn(async () => ({ bytes: 10, label: 'again' }));
  await figures.get(1, 'title', reload);
  await figures.get(2, 'title', reload);
  expect(reload).toHaveBeenCalledTimes(1);
  figures.invalidate();
  expect(figures.bytes).toBe(0);
});

test('evicts the least recently read titles to stay within its byte budget', async () => {
  const figures = cache(100);
  await figures.get(1, 'title', async () => ({ bytes: 40, label: 'one' }));
  await figures.get(2, 'title', async () => ({ bytes: 40, label: 'two' }));
  await figures.get(1, 'title', async () => ({ bytes: 40, label: 'unused' }));
  await figures.get(3, 'title', async () => ({ bytes: 40, label: 'three' }));
  expect(figures.bytes).toBe(80);
  const reload = vi.fn(async () => ({ bytes: 40, label: 'again' }));
  expect((await figures.get(1, 'title', reload)).label).toBe('one');
  expect((await figures.get(2, 'title', reload)).label).toBe('again');
  expect(reload).toHaveBeenCalledTimes(1);
});

test('serves a title larger than the budget without keeping it', async () => {
  const figures = cache(100);
  expect((await figures.get(1, 'title', async () => ({ bytes: 101, label: 'big' }))).label).toBe('big');
  expect(figures.bytes).toBe(0);
});

test('reloads a title once its time to live has passed', async () => {
  const figures = cache(100, 1000);
  const now = vi.spyOn(Date, 'now').mockReturnValue(0);
  await figures.get(1, 'title', async () => ({ bytes: 10, label: 'old' }));
  now.mockReturnValue(1000);
  expect((await figures.get(1, 'title', async () => ({ bytes: 10, label: 'new' }))).label).toBe('new');
  expect(figures.bytes).toBe(10);
});
