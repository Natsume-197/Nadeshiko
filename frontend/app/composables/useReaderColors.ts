import type { DictionaryMessage } from 'nanahoshi-reader-app';
import { VOCABULARY_LOOKUP_MAX_IDS } from '@brigadasos/nadeshiko-shared/vocabularyLookup';
import type { VocabStateName } from '~/composables/useVocabulary';
import { userStore } from '~/stores/auth';

/** The states that are coloured, each with its colour over a dark and over a light page. */
const COLORS = {
  unknown: { dark: '#5eead4', light: '#0f766e' },
  learning: { dark: '#f87171', light: '#c02f2c' },
  new: { dark: '#b9a3ff', light: '#6d3fd1' },
} as const;
type Colored = keyof typeof COLORS;

/**
 * The colours of the words of an open book (`reader/WordCard.vue`): it finds the words of the sentences the reader
 * sends, and says how each one is painted by the vocabulary of whoever reads, and which ones they know. They are in the
 * settings of the reader, where each colour can be turned off. Of the words that are not known, only the `common` most
 * common ones are coloured, or all of them if it is 0: a novel has too many.
 */
export function useReaderColors(tell: (message: DictionaryMessage) => void, common: Ref<number>) {
  const { t } = useI18n();
  const user = userStore();
  const localePath = useLocalePath();
  const { openLoginModal } = useLoginModal();
  const { overview, loadOverview, isEnabled, hasProfile, sessionOverrides, wordStates } = useVocabulary();
  const states = new Map<number, VocabStateName>();
  /** How common each word is, asked only when it matters. */
  const ranks = new Map<number, number>();
  /** Asked for by the reader, so the words of its book. */
  const keys = new Set<number>();
  let dark = true;

  /**
   * Offers the colours, which need a vocabulary: without one every word would be new. What is missing is said in the
   * settings of the reader.
   */
  async function offer() {
    await loadOverview();
    if (!user.isLoggedIn) tell({ type: 'reader:colors-need', text: t('reader.colors.signIn') });
    else if (isEnabled.value && hasProfile.value) tell({ type: 'reader:colors', known: true });
    // Without an answer it is not known whether there is one.
    else if (overview.value) tell({ type: 'reader:colors-need', text: t('reader.colors.addVocabulary') });
  }

  /** What the reader showed as missing was pressed. */
  function help() {
    if (user.isLoggedIn) void navigateTo(localePath('/tools/vocabulary'));
    else openLoginModal('reader_colors');
  }

  async function findWords(id: number, sentences: string[]) {
    try {
      const { words, readings } = await $fetch<{ words: number[][]; readings: string[][] }>(
        '/v1/user/vocabulary/sentences',
        { method: 'POST', body: { sentences }, retry: 0 },
      );
      tell({ type: 'reader:words', id, words, readings });
    } catch {
      // Without words, the reader asks again later.
      tell({ type: 'reader:words', id });
    }
  }

  /** The state now: the marks of this visit, made in the card, go before what was read at first. */
  function stateOf(id: number): VocabStateName | 'covered' | undefined {
    return sessionOverrides.value[id] ?? wordStates.value[id]?.state ?? states.get(id);
  }

  const isWanted = (id: number, state: Colored) =>
    state !== 'unknown' || !common.value || (ranks.get(id) ?? 0) <= common.value;

  /** Maps unified word states into the reader's colour buckets (`young` → `learning`, `suspended` → `unknown`). */
  function colorBucketOf(id: number): Colored | 'known' | 'ignored' | undefined {
    const raw = stateOf(id);
    if (!raw) return undefined;
    if (raw === 'known' || raw === 'mature' || raw === 'mastered' || raw === 'covered') return 'known';
    if (raw === 'young' || raw === 'learning') return 'learning';
    if (raw === 'suspended') return 'unknown';
    return raw;
  }

  function paint() {
    if (keys.size === 0) return;
    const marks = (Object.keys(COLORS) as Colored[]).map((state) => ({
      id: state,
      name: t(`reader.colors.${state}`),
      color: COLORS[state][dark ? 'dark' : 'light'],
      keys: [...keys].filter((id) => colorBucketOf(id) === state && isWanted(id, state)),
    }));
    const known = [...keys].filter((id) => colorBucketOf(id) === 'known');
    tell({ type: 'reader:marks', marks, known });
  }

  async function paintKeys(asked: number[], overDark: boolean) {
    dark = overDark;
    for (const id of asked) keys.add(id);
    await askStates();
    paint();
  }

  async function askStates() {
    const ranked = common.value > 0;
    const missing = [...keys].filter((id) => !states.has(id) || (ranked && !ranks.has(id)));
    try {
      for (let from = 0; from < missing.length; from += VOCABULARY_LOOKUP_MAX_IDS) {
        const part = missing.slice(from, from + VOCABULARY_LOOKUP_MAX_IDS);
        const answer = await $fetch<
          Record<'known' | 'ignored' | 'learning' | 'new', number[]> & { ranks?: Record<number, number> }
        >('/v1/user/vocabulary/states/lookup', { method: 'POST', body: { ids: part, ranks: ranked } });
        for (const id of part) {
          states.set(id, 'unknown');
          if (answer.ranks) ranks.set(id, answer.ranks[id] ?? Number.POSITIVE_INFINITY);
        }
        // `new` last: those words are in `learning` too.
        for (const state of ['known', 'ignored', 'learning', 'new'] as const)
          for (const id of answer[state] ?? []) states.set(id, state);
      }
    } catch {
      // The words that could not be asked for have no colour until the next piece of the book, which asks again.
    }
  }

  watch([() => user.isLoggedIn, hasProfile], () => void offer());
  watch([sessionOverrides, wordStates], paint);
  watch(common, async () => {
    await askStates();
    paint();
  });

  return { offer, help, findWords, paintKeys };
}
