import { VOCABULARY_LOOKUP_MAX_RANK } from '@brigadasos/nadeshiko-shared/vocabularyLookup';
import { useLocalStorage } from '@vueuse/core';
import type { DictionaryMessage } from 'nanahoshi-reader-app';

/** How many of the most common words may be coloured, when not all are. */
const LIMITS = [VOCABULARY_LOOKUP_MAX_RANK, 5_000];

/**
 * The settings of the book reader that only we understand. It shows them in our section, among its own, and says when one
 * is changed (`reader/WordCard.vue`); like the rest of its settings, they stay in this browser.
 */
export function useReaderSettings(tell: (message: DictionaryMessage) => void) {
  const { t } = useI18n();
  const { formatNumber } = useFormat();
  /** Whether a word sounds as soon as its card opens. */
  const sounds = useLocalStorage('nd-reader-sounds', false, { writeDefaults: false });
  const chosenLimit = useLocalStorage('nd-reader-common', 0, { writeDefaults: false });
  /** Of the words that are not known, only these many most common ones are coloured; all of them, if it is 0. */
  const common = computed(() => (LIMITS.includes(chosenLimit.value) ? chosenLimit.value : 0));

  function list() {
    tell({
      type: 'reader:settings',
      settings: [
        { id: 'sounds', about: 'word', name: t('reader.settings.sounds'), value: sounds.value },
        {
          id: 'common',
          about: 'colors',
          name: t('reader.settings.common'),
          value: String(common.value),
          choices: [
            { value: '0', name: t('reader.settings.all') },
            ...LIMITS.map((limit) => ({ value: String(limit), name: formatNumber(limit) })),
          ],
        },
      ],
    });
  }

  function change(id: string, value: string | boolean) {
    if (id === 'sounds') sounds.value = value === true;
    if (id === 'common') chosenLimit.value = Number(value);
  }

  onMounted(list);
  watch([sounds, common], list);

  return { sounds, common, change };
}
