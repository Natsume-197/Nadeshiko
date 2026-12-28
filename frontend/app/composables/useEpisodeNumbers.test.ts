import type { MediaSummary } from '@brigadasos/nadeshiko-sdk';
import { beforeEach, expect, test, vi } from 'vitest';

const answers: Record<string, { resolve: (rows: object[]) => void; reject: (error: Error) => void }> = {};
vi.stubGlobal(
  '$fetch',
  (path: string) =>
    new Promise((resolve, reject) => {
      answers[path.split('/').at(-1) ?? ''] = { resolve, reject };
    }),
);

import { useEpisodeNumbers } from './useEpisodeNumbers';

const show = (publicId: string, episodeCount: number) => ({ publicId, episodeCount }) as MediaSummary;
const rows = (...numbers: number[]) => numbers.map((episodeNumber) => ({ episodeNumber }));

beforeEach(() => {
  for (const id of Object.keys(answers)) delete answers[id];
});

test('are as many as the show says until it is known which ones it has: some begin at 0', async () => {
  const { numbers, load } = useEpisodeNumbers();
  const loaded = load(show('a', 3));
  expect(numbers.value).toEqual([1, 2, 3]);
  answers.a?.resolve(rows(0, 1, 3));
  await loaded;
  expect(numbers.value).toEqual([0, 1, 3]);
});

test('stay as they are when that can not be known', async () => {
  const { numbers, load } = useEpisodeNumbers();
  const loaded = load(show('a', 2));
  answers.a?.reject(new Error('offline'));
  await loaded;
  expect(numbers.value).toEqual([1, 2]);
});

test('are of the last show that was asked for, whichever answer comes last', async () => {
  const { numbers, load } = useEpisodeNumbers();
  const both = [load(show('a', 2)), load(show('b', 1))];
  answers.b?.resolve(rows(7));
  answers.a?.resolve(rows(1, 2));
  await Promise.all(both);
  expect(numbers.value).toEqual([7]);
});
