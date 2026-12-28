import type { StudyOptions } from '~/utils/study';
import { cardFace, type FaceCard, type FilePlace } from '~/utils/studyCardFace';
import { type CardFront, nadeshikoFields, nadeshikoNoteType } from '~/utils/studyNoteType';

/** The reader's cards as notes with our own design, for the file they take away and for the deck that their Anki gets. */
export function useNadeshikoNotes() {
  const { t } = useI18n();
  const { faceContext } = useStudyFace();
  const { furiganaMode } = useHiraganaVisibility();

  const noteType = (look: Pick<StudyOptions, 'front' | 'frontReading' | 'picture' | 'pitch' | 'hideTranslation'>) =>
    nadeshikoNoteType({
      showReadings: furiganaMode.value === 'show',
      coverTranslation: look.hideTranslation,
      showTranslation: t('study.review.showTranslation'),
      showSentence: t('study.review.showSentence'),
      look,
      byEar: { label: t('study.listening.label'), question: t('study.listening.question') },
    });

  /** The fields of one, in the order of the note type. It covers the translation by itself, so that changing the setting
   * changes every card. */
  const fields = (card: FaceCard, asks: CardFront | 'sound', place?: FilePlace): string[] =>
    nadeshikoFields(cardFace(card, faceContext(false), place), asks);

  return { noteType, fields };
}
