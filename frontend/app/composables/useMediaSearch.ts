import { useTimeoutFn } from '@vueuse/core';
import type { Category, MediaSummary } from '@brigadasos/nadeshiko-sdk';
import { handleApiError } from '~/utils/apiError';

const SEARCH_MAX_RESULTS = 25;
const DEBOUNCE_MS = 120;

/**
 * Share one debounced catalogue lookup across favorite and hidden-media actions. Keep failure
 * distinct from an empty result set.
 */
export function useMediaSearch(reportKey: string, kinds?: () => readonly Category[]) {
  const sdk = useNadeshikoSdk();

  const query = ref('');
  const results = ref<MediaSummary[]>([]);
  /** What `results` answer. Empty while nothing was looked for. */
  const searched = ref('');
  const loading = ref(false);
  const failed = ref(false);

  // Restarted on each keystroke, and cancelled on unmount by `useTimeoutFn`.
  const { start: scheduleSearch, stop: cancelSearch } = useTimeoutFn(
    async (trimmedQuery: string) => {
      const asked = kinds?.();
      loading.value = true;
      failed.value = false;
      let found: MediaSummary[] | null = null;
      try {
        found = (
          await sdk.searchMedia({
            query: trimmedQuery,
            take: SEARCH_MAX_RESULTS,
            ...(asked && { filters: { category: [...asked] } }),
          })
        ).media;
      } catch (error) {
        handleApiError(reportKey, error, { toastKey: false });
      }
      // An answer that comes late is for something they no longer look for.
      if (query.value.trim() !== trimmedQuery || kinds?.().join() !== asked?.join()) return;
      results.value = found ?? [];
      failed.value = found === null;
      searched.value = trimmedQuery;
      loading.value = false;
    },
    DEBOUNCE_MS,
    { immediate: false },
  );

  const clear = () => {
    cancelSearch();
    results.value = [];
    searched.value = '';
    failed.value = false;
    loading.value = false;
  };

  watch(query, (value) => {
    const trimmed = value.trim();
    if (!trimmed) {
      clear();
      return;
    }
    scheduleSearch(trimmed);
  });

  // The same words, among titles of another kind.
  watch(
    () => kinds?.().join(),
    () => {
      const trimmed = query.value.trim();
      if (!trimmed) return;
      clear();
      loading.value = true;
      scheduleSearch(trimmed);
    },
  );

  return { query, results, searched, loading, failed };
}
