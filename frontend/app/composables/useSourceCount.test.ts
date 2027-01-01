import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { effectScope, type EffectScope, ref } from 'vue';
import type { CountedSource, NewSource, SourceOptions } from '~/utils/study';
import { useSourceCount } from './useSourceCount';

const { countSources } = vi.hoisted(() => ({ countSources: vi.fn() }));
vi.mock('~/utils/apiError', () => ({ handleApiError: vi.fn() }));
vi.mock('~/utils/study', () => ({ studyApi: { countSources } }));

const KEY = (id: string) => JSON.stringify({ kind: 'media', mediaPublicId: id });
const options = (over: Partial<SourceOptions> = {}) => ({
  what: 'cover',
  amount: 80,
  skip: 0,
  order: 'usual',
  ...over,
});
const show = (id: string, over: Partial<SourceOptions> = {}) =>
  ({ kind: 'media', mediaPublicId: id, options: options(over) }) as unknown as NewSource;
/** Each point of the hundred takes ten words, half of them still to learn. */
const cover = {
  now: 42.5,
  total: Array.from({ length: 101 }, (_, i) => i * 10),
  left: Array.from({ length: 101 }, (_, i) => i * 5),
};
const count = (over: Partial<CountedSource> = {}) => ({
  all: 1000,
  total: 800,
  left: 400,
  understood: 42.5,
  cover,
  ...over,
});
const answer = (...sources: object[]) => ({ sources, total: 900, left: 450 });

let scope: EffectScope;
function counting(...first: NewSource[]) {
  const sources = ref<NewSource[]>(first);
  return { sources, ...(scope.run(() => useSourceCount(() => sources.value)) as ReturnType<typeof useSourceCount>) };
}
const pass = (ms = 0) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  vi.useFakeTimers();
  countSources.mockReset();
  scope = effectScope();
});
afterEach(() => {
  scope.stop();
  vi.useRealTimers();
});

test('a share of a show is known at once, without asking again', async () => {
  countSources.mockResolvedValue(answer(count()));
  const { sources, stateOf, counted } = counting(show('a'));
  expect(stateOf()).toMatchObject({ counted: null, counting: true });
  await pass();
  for (const amount of [81, 95, 100]) {
    sources.value = [show('a', { amount })];
    await Promise.resolve();
    expect(stateOf()).toMatchObject({ counted: { total: amount * 10, left: amount * 5 }, counting: false });
    expect(counted.value?.of.get(KEY('a'))?.understood).toBe(42.5);
  }
  await pass(1000);
  expect(countSources).toHaveBeenCalledTimes(1);
});

test('so is the first share, when its words were counted with other options', async () => {
  countSources.mockResolvedValue(answer(count({ understood: null })));
  const { sources, stateOf, counted } = counting(show('a', { what: 'all', amount: 0 }));
  await pass();
  sources.value = [show('a', { amount: 60 })];
  await pass(1000);
  expect([stateOf().counted?.total, counted.value?.of.get(KEY('a'))?.understood]).toEqual([600, 42.5]);
  expect(countSources).toHaveBeenCalledTimes(1);

  // What changes which words there are is asked for.
  sources.value = [show('a', { amount: 60, kanjiOnly: true })];
  await Promise.resolve();
  expect(stateOf().counting).toBe(true);
  await pass(1000);
  expect(countSources).toHaveBeenCalledTimes(2);
});

test('with several, each one is known at once and all of them together are asked for', async () => {
  countSources.mockResolvedValue(answer(count(), count()));
  const { sources, stateOf } = counting(show('a'), show('b'));
  await pass();
  countSources.mockResolvedValue({ ...answer(count({ total: 600 }), count()), total: 1100, left: 500 });
  sources.value = [show('a', { amount: 60 }), show('b')];
  await Promise.resolve();
  expect(stateOf(KEY('a'))).toMatchObject({ counted: { total: 600 }, counting: false });
  expect(stateOf()).toMatchObject({ counted: { total: 900 }, counting: true });
  await pass(200);
  expect(stateOf()).toMatchObject({ counted: { total: 1100, left: 500 }, counting: false });
});

test('a failure is said in place of the number of before, and it can be asked again', async () => {
  countSources.mockResolvedValueOnce(answer(count({ cover: undefined })));
  const { sources, stateOf, retry } = counting(show('a'));
  await pass();
  countSources.mockRejectedValueOnce(new Error('504'));
  sources.value = [show('a', { amount: 90 })];
  await pass(200);
  expect(stateOf()).toMatchObject({ failed: true, counting: false, empty: false });
  expect(stateOf(KEY('a')).failed).toBe(true);

  countSources.mockResolvedValueOnce(answer(count()));
  retry();
  expect(stateOf()).toMatchObject({ failed: false, counting: true });
  await pass();
  expect(stateOf()).toMatchObject({ failed: false, counting: false, counted: { total: 900 } });
});

test('while the sentences of a show are read it says so, and asks again until they are', async () => {
  const unread = count({ cover: undefined, understood: null, total: 1000, waiting: true });
  countSources
    .mockResolvedValueOnce(answer(unread))
    .mockResolvedValueOnce(answer(unread))
    .mockResolvedValue(answer(count()));
  const { stateOf } = counting(show('a'));
  await pass();
  expect(stateOf()).toMatchObject({ waiting: true, failed: false });
  await pass(4000);
  expect(countSources).toHaveBeenCalledTimes(3);
  expect(stateOf()).toMatchObject({ waiting: false, counted: { total: 900 } });
  await pass(60_000);
  expect(countSources).toHaveBeenCalledTimes(3);
});

test('it does not wait for ever, nor after its window closes', async () => {
  const unread = count({ cover: undefined, total: 1000, waiting: true });
  countSources.mockResolvedValue(answer(unread));
  const { stateOf, retry } = counting(show('a'));
  await pass(60_000);
  expect(countSources).toHaveBeenCalledTimes(11);
  expect([stateOf().failed, stateOf(KEY('a')).failed]).toEqual([true, true]);
  retry();
  await pass();
  expect([stateOf().failed, stateOf().waiting]).toEqual([false, true]);
  scope.stop();
  await pass(60_000);
  expect(countSources).toHaveBeenCalledTimes(12);
});

test('it is sure that there are no words only of the options there are now', async () => {
  countSources.mockResolvedValueOnce(answer(count({ total: 0, cover: undefined }))).mockResolvedValue(answer(count()));
  const { sources, stateOf } = counting(show('a', { what: 'common' }));
  await pass();
  expect(stateOf(KEY('a')).empty).toBe(true);
  sources.value = [show('a', { what: 'times' })];
  await Promise.resolve();
  expect(stateOf(KEY('a')).empty).toBe(false);
});
