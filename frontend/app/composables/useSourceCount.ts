import { handleApiError } from '~/utils/apiError';
import { type CountedSource, type NewSource, studyApi } from '~/utils/study';

/** A slider or a number being typed changes more often than it is worth asking. */
const PAUSE_MS = 200;
/** The server is still reading the sentences of a show: how long until it is asked again, and how many times. */
const WAIT_MS = 2_000;
const WAITS = 10;

export interface SourceCounts {
  /** By `sourceKey`. */
  of: ReadonlyMap<string, CountedSource>;
  /** All together, where a word that two have counts once. */
  total: number;
  left: number;
}

/** What to say of one source, or of all of them together. */
export interface SourceCountState {
  /** Null until something is known. */
  counted: { total: number; left: number } | null;
  /** What there is on the screen is of other options. */
  counting: boolean;
  /** The sentences of a show are still being read. */
  waiting: boolean;
  /** It could not be asked. */
  failed: boolean;
  /** It is sure that they give no words. */
  empty: boolean;
}

const keyOf = ({ options: _, ...target }: NewSource) => JSON.stringify(target);
/** A source with its options, but for how many of its words it takes. */
function shareKey({ options, ...target }: NewSource): string {
  const { what: _what, amount: _amount, skip: _skip, ...which } = options ?? {};
  return JSON.stringify([target, which]);
}

/** What some sources would give with the options they have now, asked for again when these change. While it is asked, what
 * there was stays. Every share of a show comes with its first answer, so from then on a share asks for nothing. */
export function useSourceCount(sources: () => NewSource[]) {
  const counted = shallowRef<SourceCounts | null>(null);
  const counting = ref(false);
  const failed = ref(false);
  /** The sources whose count is of other options. */
  const old = shallowRef<ReadonlySet<string>>(new Set());
  /** The answers that say every share of a show. */
  const shares = new Map<string, CountedSource>();
  let request: AbortController | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let waits = 0;

  function atShare(source: NewSource): CountedSource | null {
    const { what, amount = 0 } = source.options ?? {};
    const answer = what === 'cover' ? shares.get(shareKey(source)) : undefined;
    const cover = answer?.cover;
    const [total, left] = [cover?.total[amount], cover?.left[amount]];
    if (!answer || !cover || total === undefined || left === undefined) return null;
    return { ...answer, total, left, understood: cover.now };
  }

  /** Shows what is known already. What several give together has to be asked, as a word of two of them counts once. */
  function showKnown(wanted: NewSource[]): boolean {
    const of = new Map(counted.value?.of);
    const unknown = new Set<string>();
    for (const source of wanted) {
      const count = atShare(source);
      if (count) of.set(keyOf(source), count);
      else unknown.add(keyOf(source));
    }
    old.value = unknown;
    if (!counted.value || unknown.size === wanted.length) return false;
    const only = wanted.length === 1 && wanted[0] ? of.get(keyOf(wanted[0])) : undefined;
    counted.value = { ...counted.value, of, ...(only && { total: only.total, left: only.left }) };
    return Boolean(only);
  }

  async function load(): Promise<void> {
    const wanted = sources();
    request?.abort();
    if (wanted.length === 0) return;
    const mine = new AbortController();
    request = mine;
    try {
      const { sources: counts, total, left } = await studyApi.countSources(wanted, mine.signal);
      if (mine.signal.aborted) return;
      const of = new Map<string, CountedSource>();
      for (const [i, source] of wanted.entries()) {
        const count = counts[i];
        if (!count) continue;
        of.set(keyOf(source), count);
        if (count.cover) shares.set(shareKey(source), count);
      }
      counted.value = { of, total, left };
      old.value = new Set([...of].filter(([, { waiting }]) => waiting).map(([key]) => key));
      failed.value = old.value.size > 0 && waits >= WAITS;
      if (old.value.size > 0 && !failed.value) {
        waits += 1;
        timer = setTimeout(load, WAIT_MS);
      }
    } catch (error) {
      if (mine.signal.aborted) return;
      failed.value = true;
      handleApiError('study:count-failed', error, { toastKey: false });
    }
    counting.value = false;
  }

  function ask(): void {
    clearTimeout(timer);
    waits = 0;
    failed.value = false;
    counting.value = true;
  }

  watch(
    () => JSON.stringify(sources()),
    () => {
      const wanted = sources();
      ask();
      if (wanted.length === 0 || showKnown(wanted)) {
        request?.abort();
        counting.value = false;
      }
      if (wanted.length === 0) {
        counted.value = null;
        shares.clear();
      }
      // With nothing on the screen there is nothing to wait with.
      else if (!counted.value) void load();
      else if (counting.value) timer = setTimeout(load, PAUSE_MS);
    },
    { immediate: true },
  );
  onScopeDispose(() => {
    clearTimeout(timer);
    request?.abort();
  });

  /** Of the source with this `sourceKey`, or of all of them together. */
  function stateOf(key?: string): SourceCountState {
    const all = counted.value;
    const count = key === undefined ? all : (all?.of.get(key) ?? null);
    const isOld = key === undefined ? counting.value : old.value.has(key);
    const asked = key === undefined ? [...(all?.of.values() ?? [])] : [all?.of.get(key)];
    const hasFailed = failed.value && (key === undefined || isOld);
    const waiting = asked.some((one) => one?.waiting);
    return {
      counted: count,
      counting: isOld && !hasFailed,
      waiting,
      failed: hasFailed,
      empty: count?.total === 0 && !isOld && !hasFailed && !waiting,
    };
  }

  return {
    counted,
    stateOf,
    retry(): void {
      ask();
      void load();
    },
  };
}
