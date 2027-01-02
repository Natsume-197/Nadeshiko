import type { WordStateInfo } from './useVocabulary';
import { formatDueIn } from '~/utils/studyCards';
import { isStudyingStanding, standingOf } from '~/utils/wordMenu';

const APPS = { anki: 'Anki', jiten: 'Jiten', jpdb: 'JPDB', wanikani: 'WaniKani' };

/** Where a word is studied, in the words of the reader. */
export function useWordPlace() {
  const { t, locale } = useI18n();

  /** Its deck and when it comes back, or the other app. Nothing for a word that is not being studied. */
  function placeOf(info: WordStateInfo): string {
    const standing = standingOf(info.state);
    if (!isStudyingStanding(standing)) return '';
    if (!info.card && !info.anki) return info.app ? APPS[info.app] : '';
    const { paused, dueIn } = info;
    const when =
      standing === 'suspended' || paused
        ? t('vocabulary.wordMenu.paused')
        : dueIn === undefined
          ? ''
          : formatDueIn(dueIn, locale.value);
    return [info.deck, when].filter(Boolean).join(' · ');
  }

  return { placeOf };
}
