import { beforeEach, expect, test, vi } from 'vitest';
import { ref } from 'vue';

const { handleApiError } = vi.hoisted(() => ({ handleApiError: vi.fn() }));
vi.mock('~/utils/apiError', () => ({ handleApiError }));
/** What the server lists, and how much of each title the reader knows. */
const listMedia = vi.fn();
const known: Record<string, { knownWordPct: number }> = {
  a: { knownWordPct: 40 },
  b: { knownWordPct: 72 },
  watched: { knownWordPct: 99 },
  tube: { knownWordPct: 95 },
};
const catalog = vi.fn(async (_url: string, { body }: { body: object }) => ({
  ...(await listMedia(body)),
  coverage: known,
}));
vi.stubGlobal('$fetch', catalog);
const mediaCoverage = ref<Record<string, { knownWordPct: number } | null>>({});
vi.stubGlobal('useVocabulary', () => ({
  loadOverview: async () => {},
  keepMediaCoverage: (ids: string[], coverage: Record<string, { knownWordPct: number }>) => {
    mediaCoverage.value = {
      ...mediaCoverage.value,
      ...Object.fromEntries(ids.map((id) => [id, coverage[id] ?? null])),
    };
  },
  mediaCoverage,
}));
vi.stubGlobal('useTrackerSync', () => ({
  load: async () => null,
  titleStatus: (id: string) => (id === 'watched' ? { status: 'COMPLETED' } : null),
}));

import { ALL_CATEGORIES } from '~/utils/categories';
import { useShowIdeas } from './useShowIdeas';

beforeEach(() => vi.clearAllMocks());
const show = (publicId: string, category = 'ANIME') => ({ publicId, category });

test('the best known go first, without the watched ones or YouTube, and the rest as they came', async () => {
  listMedia.mockResolvedValue({
    media: [show('c'), show('a'), show('watched'), show('tube', 'YOUTUBE'), show('b'), show('d')],
  });
  const { ideas, percentOf, loaded, load } = useShowIdeas();
  expect(loaded.value).toBe(false);
  expect(ideas.value).toEqual([]);
  await load();
  // How much of each one they know comes in the same answer.
  expect(catalog).toHaveBeenCalledTimes(1);
  expect(catalog).toHaveBeenCalledWith(
    '/v1/search/comprehension/media/catalog',
    expect.objectContaining({ method: 'POST' }),
  );
  expect(ideas.value.map((one) => [one.publicId, percentOf(one)])).toEqual([
    ['b', 72],
    ['a', 40],
    ['c', null],
    ['d', null],
  ]);
});

test('each kind has its own easiest ones, which are asked for once', async () => {
  const listed: Record<string, object[]> = { AUDIOBOOK: [show('book', 'AUDIOBOOK')], YOUTUBE: [] };
  listMedia.mockImplementation(async ({ category }: { category?: string }) => ({
    media: category ? listed[category] : [show('a'), show('tube', 'YOUTUBE')],
  }));
  const { ideas, loaded, load } = useShowIdeas(ALL_CATEGORIES);
  const ids = () => ideas.value.map(({ publicId }) => publicId);
  await load();
  expect(ids()).toEqual(['tube', 'a']);
  await load('AUDIOBOOK');
  expect(listMedia).toHaveBeenLastCalledWith({ sort: 'EASIEST', take: 40, category: 'AUDIOBOOK' });
  expect(ids()).toEqual(['book']);
  await load('YOUTUBE');
  expect([ids(), loaded.value]).toEqual([[], true]);
  await load();
  expect(ids()).toEqual(['tube', 'a']);
  expect(listMedia).toHaveBeenCalledTimes(3);
});

test('without a connection it says so, and it can be asked again', async () => {
  listMedia.mockRejectedValueOnce(new Error('offline'));
  const { ideas, failed, load } = useShowIdeas();
  await load();
  expect([ideas.value, failed.value]).toEqual([[], true]);
  expect(handleApiError).toHaveBeenCalledWith('study:show-ideas-failed', expect.any(Error), { toastKey: false });
  listMedia.mockResolvedValue({ media: [show('b')] });
  await load();
  expect([ideas.value.length, failed.value]).toEqual([1, false]);
});
