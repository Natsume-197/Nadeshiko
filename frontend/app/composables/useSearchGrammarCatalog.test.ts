import { beforeEach, describe, expect, test, vi } from 'vitest';
import { computed, readonly, ref, type Ref } from 'vue';
import type { SearchableGrammarPoint } from '~/utils/grammar';

const states = new Map<string, Ref<unknown>>();
vi.stubGlobal('useState', <T>(key: string, init: () => T) => {
  if (!states.has(key)) states.set(key, ref(init()));
  return states.get(key) as Ref<T>;
});
vi.stubGlobal('computed', computed);
vi.stubGlobal('readonly', readonly);
const fetchMock = vi.fn();
vi.stubGlobal('$fetch', fetchMock);

const { useSearchGrammarCatalog } = await import('./useSearchGrammarCatalog');

const point = (slug: string, searchSlug = slug): SearchableGrammarPoint => ({
  slug,
  searchSlug,
  name: slug,
  pattern: `〜${slug}`,
  meaning: '',
  level: 'N5',
  sentences: 1,
});

beforeEach(() => {
  states.clear();
  fetchMock.mockReset();
});

describe('useSearchGrammarCatalog', () => {
  test('loads once per session, shared by every caller', async () => {
    fetchMock.mockResolvedValue({ points: [point('kara')] });

    await Promise.all([useSearchGrammarCatalog().load(), useSearchGrammarCatalog().load()]);
    await useSearchGrammarCatalog().load();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith('/api/grammar/searchable');
    expect(useSearchGrammarCatalog().points.value.map((p) => p.slug)).toEqual(['kara']);
    expect(useSearchGrammarCatalog().loaded.value).toBe(true);
  });

  test('finds a point by its own slug, and by the slug it searches as when nothing else has it', async () => {
    fetchMock.mockResolvedValue({
      points: [point('te-iru-progressive', 'te-iru'), point('te-iru-state', 'te-iru'), point('kara')],
    });
    const catalog = useSearchGrammarCatalog();

    await catalog.load();

    expect(catalog.bySlug.value.get('te-iru')?.slug).toBe('te-iru-progressive');
    expect(catalog.bySlug.value.get('te-iru-state')?.slug).toBe('te-iru-state');
    expect(catalog.bySlug.value.get('kara')?.slug).toBe('kara');
  });

  test('a failed load is reported and can be tried again', async () => {
    fetchMock.mockRejectedValueOnce(new Error('down')).mockResolvedValueOnce({ points: [point('kara')] });
    const catalog = useSearchGrammarCatalog();

    await catalog.load();
    expect(catalog.failed.value).toBe(true);
    expect(catalog.loading.value).toBe(false);

    await catalog.load();
    expect(catalog.failed.value).toBe(false);
    expect(catalog.points.value).toHaveLength(1);
  });

  test('an answer without points is an empty catalog', async () => {
    fetchMock.mockResolvedValue(null);
    const catalog = useSearchGrammarCatalog();

    await catalog.load();

    expect(catalog.points.value).toEqual([]);
    expect(catalog.loaded.value).toBe(true);
  });
});
