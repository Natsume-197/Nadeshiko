import type { SearchableGrammarPoint } from '~/utils/grammar';

/**
 * Lazily loads the catalog of searchable grammar points (`/api/grammar/searchable`) once per session, shared across
 * every page that mounts the search bar or renders active grammar chips.
 */
export function useSearchGrammarCatalog() {
  const points = useState<SearchableGrammarPoint[]>('search-grammar-catalog-points', () => []);
  const loaded = useState<boolean>('search-grammar-catalog-loaded', () => false);
  const loading = useState<boolean>('search-grammar-catalog-loading', () => false);
  const failed = useState<boolean>('search-grammar-catalog-failed', () => false);

  const bySlug = computed(() => {
    const map = new Map<string, SearchableGrammarPoint>();
    for (const point of points.value) {
      map.set(point.slug, point);
      if (!map.has(point.searchSlug)) map.set(point.searchSlug, point);
    }
    return map;
  });

  async function load(): Promise<void> {
    if (loaded.value || loading.value) return;
    loading.value = true;
    failed.value = false;
    try {
      const response = await $fetch<{ points: SearchableGrammarPoint[] }>('/api/grammar/searchable');
      points.value = response?.points ?? [];
      loaded.value = true;
    } catch {
      failed.value = true;
    } finally {
      loading.value = false;
    }
  }

  return {
    points: readonly(points),
    loaded: readonly(loaded),
    loading: readonly(loading),
    failed: readonly(failed),
    bySlug,
    load,
  };
}
