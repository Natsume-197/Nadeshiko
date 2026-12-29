import { type DictionaryPage, dictionaryPages } from '~/utils/cardDictionaries';
import type { CardLook, StudyCard } from '~/utils/study';
import { MAX_SENSES } from '~/utils/studyCardFace';
import { type DictionaryWord, glossPreference } from '~/utils/wordCard';
import { fetchWord } from '~/utils/wordLookup';

/** Ours, in the stack of the reader. */
const BUILTIN = 'jmdict';

/** What the reader's dictionaries say of the word of a card, a page for each. The card comes with ours; theirs are asked
 * for with the front, as the search does, to be there when the answer shows. Until they come, or if they do not, ours
 * is there. A card this device keeps has nobody to ask, and one with a meaning of its own has nothing to ask. */
export function useCardDictionaries(card: () => StudyCard, look: () => Pick<CardLook, 'dictionaries'>) {
  const { locale } = useI18n();
  const user = userStore();
  const { englishMode, spanishMode } = useTranslationVisibility();
  const { dictionaryGlossLanguages } = useTranslationLanguages();

  const theirs = shallowRef<{ of: string; word: DictionaryWord } | null>(null);
  const asked = computed(() => {
    const { word, kept, meaning } = card();
    const stack = user.customDictionariesFingerprint;
    return stack && !kept && !meaning ? `${stack} ${word.id}` : '';
  });
  watch(
    [asked, locale],
    async ([of]) => {
      if (!of) return;
      const { id, headword, reading } = card().word;
      const { candidates } = await fetchWord(
        { lemma: headword, surface: headword, reading: reading ?? '', pos: '' },
        locale.value,
      );
      const word = candidates.find((one) => one.id === id);
      if (word && of === asked.value) theirs.value = { of, word };
    },
    { immediate: true },
  );

  const pages = computed((): DictionaryPage[] => {
    const word = theirs.value && theirs.value.of === asked.value ? theirs.value.word : card().word;
    const modes = { en: englishMode.value, es: spanishMode.value };
    const preference = glossPreference(locale.value, modes, dictionaryGlossLanguages.value);
    return dictionaryPages(word, preference, MAX_SENSES, look().dictionaries);
  });
  /** Those for a template of the community, which has its own way to show ours when there is nothing else. */
  const theirPages = computed(() => (pages.value.some(({ id }) => id !== BUILTIN) ? pages.value : []));
  return { pages, theirPages };
}
