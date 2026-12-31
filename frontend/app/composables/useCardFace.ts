import type { TranslationLanguage } from '~/composables/useTranslationLanguages';
import { type CardLook, sceneResult, shownScene, type StudyCard } from '~/utils/study';
import { fetchKanji, type KanjiCardData } from '~/utils/kanjiLookup';
import { segmentTextHtml } from '~/utils/safeHighlight';
import { MAX_SENSES, sceneSource, wordReading } from '~/utils/studyCardFace';
import { matchRuns } from '~/utils/tokenEnrichment';
import {
  cardSenses,
  glossLanguageFor,
  glossPreference,
  headwordFurigana,
  kanjiIn,
  pitchPatterns,
} from '~/utils/wordCard';

/** The translation that the reader brought says nowhere which language it is in. */
const OWN = 'own';

/** What a card of ours says of its word and of its scene, or of the reader's own, in the languages they read. `look` is what
 * they want of it. */
export function useCardFace(
  card: () => StudyCard,
  look: () => Pick<CardLook, 'pitch' | 'rank' | 'kanji' | 'hideTranslation'>,
) {
  const { t, locale } = useI18n();
  const { mediaName } = useMediaName();
  const { englishMode, spanishMode } = useTranslationVisibility();
  const { languages, dictionaryGlossLanguages } = useTranslationLanguages();

  const word = computed(() => card().word);
  const furigana = computed(() => headwordFurigana(word.value));
  /** Printed only for a word with kanji whose ruby is missing. */
  const reading = computed(() => (furigana.value.some((part) => part.reading) ? '' : wordReading(word.value)));
  const pitch = computed(() => (look().pitch ? pitchPatterns(word.value, word.value.reading) : []));
  const rank = computed(() => (look().rank ? (word.value.frequency ?? null) : null));

  /** Asked for with the front, to be there when the answer shows. A card this device keeps has nobody to ask. */
  const kanji = shallowRef<KanjiCardData[]>([]);
  const asksKanji = computed(() => (look().kanji && !card().kept ? word.value.headword : ''));
  watch(
    asksKanji,
    async (headword) => {
      const language = glossLanguageFor(locale.value);
      const found = await Promise.all(kanjiIn(headword).map((character) => fetchKanji(character, language)));
      if (headword === asksKanji.value) kanji.value = found.flatMap(({ card: one }) => one ?? []);
    },
    { immediate: true },
  );

  const own = computed(() => card().own ?? null);
  const scene = computed(() => {
    const { scene: ours } = card();
    return ours && !own.value ? sceneResult(ours) : null;
  });
  /** Either of them. */
  const shown = computed(() => shownScene(card()));
  const sentence = computed(() => shown.value?.sentence ?? null);
  const sentenceRuns = computed(() =>
    sentence.value ? matchRuns(sentence.value.content, 0, sentence.value.matchSpans) : [],
  );
  const source = computed(() => {
    if (own.value) return t('study.review.ownScene');
    return scene.value ? sceneSource(scene.value, { mediaName, t }) : '';
  });

  const modes = computed(() => ({ en: englishMode.value, es: spanishMode.value }));
  const senses = computed(() =>
    cardSenses(word.value, glossPreference(locale.value, modes.value, dictionaryGlossLanguages.value), MAX_SENSES),
  );

  /** The sentence of a word that no scene says: the first of its dictionary, whatever language its meanings show in. */
  const example = computed(() => {
    const all = (word.value.entries ?? []).flatMap((entry) => entry.senses ?? []);
    return shown.value ? null : (all.flatMap((sense) => sense.examples ?? [])[0] ?? null);
  });
  const exampleRuns = computed(() => {
    if (!example.value) return [];
    const { ja, text = word.value.headword } = example.value;
    const b = ja.indexOf(text);
    return matchRuns(ja, 0, b < 0 ? [] : [{ b, e: b + text.length, kind: 'word' }]);
  });

  const uncovered = ref(new Set<string>());
  const uncover = (language: string) => {
    uncovered.value = new Set([...uncovered.value, language]);
  };
  const coverAll = () => {
    uncovered.value = new Set();
  };
  watch(() => [card().key, card().scene?.segment.publicId, card().own?.picture], coverAll);

  const modeOf = (language: TranslationLanguage) => (language === 'EN' ? englishMode.value : spanishMode.value);
  /** The languages whose translations show, covered or not. */
  const translated = computed(() => languages.value.filter((language) => modeOf(language) !== 'hidden'));
  const translations = computed(() => {
    const segment = scene.value?.segment;
    const english = example.value ? { content: example.value.en, isMachineTranslated: false } : segment?.textEn;
    return translated.value.flatMap((language) => {
      const text = language === 'EN' ? english : segment?.textEs;
      if (!text?.content) return [];
      const covered = (look().hideTranslation || modeOf(language) === 'spoiler') && !uncovered.value.has(language);
      return [{ language, html: segmentTextHtml(text), machine: text.isMachineTranslated, covered }];
    });
  });
  /** The one the reader brought goes like any of those they read. */
  const ownTranslation = computed(() => {
    if (!own.value?.translation || translated.value.length === 0) return null;
    const isCovered = translated.value.some((language) => modeOf(language) === 'spoiler');
    const covered = (look().hideTranslation || isCovered) && !uncovered.value.has(OWN);
    return { language: OWN, text: own.value.translation, covered };
  });

  return {
    word,
    furigana,
    reading,
    pitch,
    rank,
    kanji,
    own,
    scene,
    shown,
    sentence,
    sentenceRuns,
    source,
    senses,
    example,
    exampleRuns,
    translated,
    translations,
    ownTranslation,
    uncover,
    coverAll,
  };
}
