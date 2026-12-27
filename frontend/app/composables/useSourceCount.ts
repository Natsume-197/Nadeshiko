import { handleApiError } from '~/utils/apiError';
import { type CountedSource, type NewSource, studyApi } from '~/utils/study';

/** A slider or a number being typed changes more often than it is worth asking. */
const PAUSE_MS = 200;

export interface SourceCounts {
  /** By `sourceKey`. */
  of: ReadonlyMap<string, CountedSource>;
  /** All together, where a word that two have counts once. */
  total: number;
  left: number;
}

/** What some sources would give with the options they have now, asked for again when these change. While it is asked, what
 * there was stays. */
export function useSourceCount(sources: () => NewSource[]) {
  const counted = shallowRef<SourceCounts | null>(null);
  /** What there is on the screen is of other options. */
  const counting = ref(false);
  let request: AbortController | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  async function load(): Promise<void> {
    const wanted = sources();
    request?.abort();
    if (wanted.length === 0) return;
    const mine = new AbortController();
    request = mine;
    try {
      const { sources: counts, total, left } = await studyApi.countSources(wanted, mine.signal);
      if (mine.signal.aborted) return;
      const of = new Map(
        counts.flatMap((count, i) => {
          const { options: _, ...target } = wanted[i] ?? {};
          return [[JSON.stringify(target), count] as const];
        }),
      );
      counted.value = { of, total, left };
    } catch (error) {
      if (mine.signal.aborted) return;
      handleApiError('study:count-failed', error, { toastKey: false });
    }
    counting.value = false;
  }

  watch(
    () => JSON.stringify(sources()),
    (now) => {
      clearTimeout(timer);
      const isAny = now !== '[]';
      counting.value = isAny;
      if (!isAny) {
        request?.abort();
        counted.value = null;
      }
      // With nothing on the screen there is nothing to wait with.
      else if (counted.value) timer = setTimeout(load, PAUSE_MS);
      else void load();
    },
    { immediate: true },
  );
  onScopeDispose(() => {
    clearTimeout(timer);
    request?.abort();
  });

  return { counted, counting };
}
