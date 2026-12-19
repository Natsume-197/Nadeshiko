import type { SearchableGrammarPoint } from '~/utils/grammar';

const HAS_JAPANESE_RE = /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u;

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

  const byName = computed(() => {
    const map = new Map<string, SearchableGrammarPoint>();
    for (const point of points.value) {
      if (!map.has(point.name)) map.set(point.name, point);
    }
    return map;
  });

  /** Resolve a grammar point from either its slug/searchSlug (`te-iru`) or its Japanese URL name (`ている-進行`). */
  const find = (value: string): SearchableGrammarPoint | undefined =>
    bySlug.value.get(value) ?? byName.value.get(value);

  /** Translate a URL value (Japanese name or legacy romaji slug) to the canonical `searchSlug` the backend expects. */
  const toSearchSlug = (value: string): string => find(value)?.searchSlug ?? value;

  /** Translate a slug/name to the canonical Japanese name shown in URLs, history, and clipboard text. */
  const toUrlName = (value: string): string => find(value)?.name ?? value;

  /** Display label for a grammar chip: Japanese pattern once loaded, never flashing a raw romaji slug while loading. */
  const labelFor = (value: string): string => {
    const found = find(value);
    if (found) return found.pattern;
    if (HAS_JAPANESE_RE.test(value)) return value;
    return !loaded.value && !failed.value ? '…' : value;
  };

  async function load(): Promise<void> {
    if (loaded.value || loading.value) return;
    loading.value = true;
    failed.value = false;
    try {
      const fetcher = import.meta.server && typeof useRequestFetch === 'function' ? useRequestFetch() : $fetch;
      const response = await fetcher<{ points: SearchableGrammarPoint[] }>('/api/grammar/searchable');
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
    byName,
    find,
    toSearchSlug,
    toUrlName,
    labelFor,
    load,
  };
}
