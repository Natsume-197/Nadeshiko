import { beforeEach, describe, expect, test, vi } from 'vitest';
import { ref, type Ref } from 'vue';
import type { SearchableGrammarPoint } from '~/utils/grammar';
import { useSearchGrammarCatalog } from './useSearchGrammarCatalog';

const point: SearchableGrammarPoint = {
  slug: 'desu',
  searchSlug: 'da',
  name: 'です',
  pattern: 'です',
  meaning: 'to be',
  level: 'N5',
  sentences: 12,
};
const fetchCatalog = vi.fn<() => Promise<{ points: SearchableGrammarPoint[] }>>();

beforeEach(() => {
  const state = new Map<string, Ref<unknown>>();
  vi.stubGlobal('useState', (key: string, init: () => unknown) => {
    let value = state.get(key);
    if (!value) {
      value = ref(init());
      state.set(key, value);
    }
    return value;
  });
  fetchCatalog.mockReset();
  vi.stubGlobal('$fetch', fetchCatalog);
});

describe('search grammar catalog', () => {
  test('shares the pending request and loaded catalog between search bars', async () => {
    const pending = Promise.withResolvers<{ points: SearchableGrammarPoint[] }>();
    fetchCatalog.mockReturnValue(pending.promise);
    const first = useSearchGrammarCatalog();
    const second = useSearchGrammarCatalog();
    expect(first.loaded.value).toBe(false);
    const loading = first.load();
    expect(second.loading.value).toBe(true);
    await second.load();
    expect(fetchCatalog).toHaveBeenCalledExactlyOnceWith('/api/grammar/searchable');
    pending.resolve({ points: [point] });
    await loading;
    expect(second.points.value).toEqual([point]);
    expect(second.loaded.value).toBe(true);
    expect(second.loading.value).toBe(false);
    expect(second.failed.value).toBe(false);
    await second.load();
    expect(fetchCatalog).toHaveBeenCalledTimes(1);
  });

  test('reports a failed load and allows a later successful retry', async () => {
    fetchCatalog.mockRejectedValueOnce(new Error('unavailable')).mockResolvedValueOnce({ points: [point] });
    const catalog = useSearchGrammarCatalog();
    await catalog.load();
    expect(catalog.failed.value).toBe(true);
    expect(catalog.loaded.value).toBe(false);
    expect(catalog.loading.value).toBe(false);
    expect(catalog.points.value).toEqual([]);
    await catalog.load();
    expect(catalog.failed.value).toBe(false);
    expect(catalog.loaded.value).toBe(true);
    expect(catalog.points.value).toEqual([point]);
  });

  test('resolves lesson aliases while keeping a canonical slug authoritative', async () => {
    const canonical = { ...point, slug: 'da', name: 'だ', pattern: 'だ' };
    fetchCatalog.mockResolvedValue({ points: [point, canonical] });
    const catalog = useSearchGrammarCatalog();
    await catalog.load();
    expect(catalog.bySlug.value.get('desu')).toEqual(point);
    expect(catalog.bySlug.value.get('da')).toEqual(canonical);
    expect(catalog.bySlug.value.get('unknown')).toBeUndefined();
  });
});
