import {
  mdiCalendarArrowRight,
  mdiCheckAll,
  mdiEyeOffOutline,
  mdiPause,
  mdiPlay,
  mdiRestart,
  mdiRestore,
  mdiTrashCanOutline,
} from '@mdi/js';
import type { CardChange } from '~/utils/studyCards';

const ICONS: Record<CardChange, string> = {
  later: mdiCalendarArrowRight,
  suspend: mdiPause,
  resume: mdiPlay,
  known: mdiCheckAll,
  ignore: mdiEyeOffOutline,
  restart: mdiRestart,
  remove: mdiTrashCanOutline,
  restore: mdiRestore,
};

/** How each thing that can be done with some cards looks, and what it is called for that many. */
export function useCardChanges() {
  const { t } = useI18n();
  const names: Record<CardChange, (count: number) => string> = {
    later: () => t('study.later.action'),
    suspend: () => t('study.source.pause'),
    resume: () => t('study.source.resume'),
    known: (count) => t('study.cards.known', count),
    ignore: (count) => t('study.cards.ignore', count),
    restart: () => t('study.review.restart'),
    remove: (count) => t('study.cards.remove', count),
    restore: () => t('study.cards.restore'),
  };
  return {
    lookOf: (action: CardChange, count = 1) => ({ action, icon: ICONS[action], name: names[action](count) }),
  };
}
