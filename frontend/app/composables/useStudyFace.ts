import type { StudyCard } from '~/utils/study';
import type { FaceContext } from '~/utils/studyCardFace';
import { CARD_TAG, SENSITIVE_TAG } from '~/utils/studyTemplate';
import { glossPreference } from '~/utils/wordCard';

/** How this reader wants the cards they see and take away: which languages, which ones covered, what is sensitive. */
export function useStudyFace() {
  const { t, locale } = useI18n();
  const { mediaName } = useMediaName();
  const { shouldBlur } = useContentRating();
  const { englishMode, spanishMode } = useTranslationVisibility();
  const { languages, dictionaryGlossLanguages } = useTranslationLanguages();

  /** Only in the browser: it links to the address the reader is on. */
  function faceContext(coverTranslations: boolean): FaceContext {
    const modes = { EN: englishMode.value, ES: spanishMode.value };
    return {
      preference: glossPreference(locale.value, { en: modes.EN, es: modes.ES }, dictionaryGlossLanguages.value),
      translations: languages.value
        .filter((language) => modes[language] !== 'hidden')
        .map((language) => ({ language, covered: coverTranslations || modes[language] === 'spoiler' })),
      mediaName,
      t,
      origin: window.location.origin,
    };
  }

  const cardTags = ({ scene }: Pick<StudyCard, 'scene'>): string[] =>
    scene && shouldBlur(scene.segment.contentRating) ? [CARD_TAG, SENSITIVE_TAG] : [CARD_TAG];

  return { faceContext, cardTags };
}
