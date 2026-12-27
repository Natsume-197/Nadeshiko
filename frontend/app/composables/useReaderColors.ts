import type { DictionaryMessage } from 'nanahoshi-reader-app';
import type { VocabStateName } from '~/composables/useVocabulary';

/** The states that are coloured, each with its colour over a dark and over a light page. */
const COLORS = {
  unknown: { dark: '#5eead4', light: '#0f766e' },
  learning: { dark: '#f87171', light: '#c02f2c' },
  new: { dark: '#b9a3ff', light: '#6d3fd1' },
} as const;
type Colored = keyof typeof COLORS;

/** What `/v1/user/vocabulary/states/lookup` takes at once. */
const LOOKUP_MAX = 5_000;

/**
 * The colours of the words of an open book (`reader/WordCard.vue`): it finds the words of the sentences the reader
 * sends, and says how each one is painted by the vocabulary of whoever reads. They are in the settings of the reader,
 * where each colour can be turned off.
 */
export function useReaderColors(tell: (message: DictionaryMessage) => void) {
  const { t } = useI18n();
  const { loadOverview, isEnabled, hasProfile, sessionOverrides, wordStates } = useVocabulary();
  const states = new Map<number, VocabStateName>();
  /** Asked for by the reader, so the words of its book. */
  const keys = new Set<number>();
  let dark = true;

  /** Offers the colours, which need a vocabulary: without one every word would be new. */
  async function offer() {
    await loadOverview();
    if (isEnabled.value && hasProfile.value) tell({ type: 'reader:colors' });
  }

  async function findWords(id: number, sentences: string[]) {
    try {
      const { words } = await $fetch<{ words: number[][] }>('/v1/user/vocabulary/sentences', {
        method: 'POST',
        body: { sentences },
        retry: 0,
      });
      tell({ type: 'reader:words', id, words });
    } catch {
      // Without words, the reader asks again later.
      tell({ type: 'reader:words', id });
    }
  }

  /** The state now: the marks of this visit, made in the card, go before what was read at first. */
  function stateOf(id: number): VocabStateName | 'covered' | undefined {
    return sessionOverrides.value[id] ?? wordStates.value[id]?.state ?? states.get(id);
  }

  function paint() {
    if (keys.size === 0) return;
    const marks = (Object.keys(COLORS) as Colored[]).map((state) => ({
      id: state,
      name: t(`reader.colors.${state}`),
      color: COLORS[state][dark ? 'dark' : 'light'],
      keys: [...keys].filter((id) => stateOf(id) === state),
    }));
    tell({ type: 'reader:marks', marks });
  }

  async function paintKeys(asked: number[], overDark: boolean) {
    dark = overDark;
    for (const id of asked) keys.add(id);
    const missing = [...keys].filter((id) => !states.has(id));
    try {
      for (let from = 0; from < missing.length; from += LOOKUP_MAX) {
        const part = missing.slice(from, from + LOOKUP_MAX);
        const answer = await $fetch<Record<'known' | 'ignored' | 'learning' | 'new', number[]>>(
          '/v1/user/vocabulary/states/lookup',
          { method: 'POST', body: { ids: part } },
        );
        for (const id of part) states.set(id, 'unknown');
        // `new` last: those words are in `learning` too.
        for (const state of ['known', 'ignored', 'learning', 'new'] as const)
          for (const id of answer[state] ?? []) states.set(id, state);
      }
    } catch {
      // The words that could not be asked for have no colour until the next piece of the book, which asks again.
    }
    paint();
  }

  watch([sessionOverrides, wordStates], paint);

  return { offer, findWords, paintKeys };
}
