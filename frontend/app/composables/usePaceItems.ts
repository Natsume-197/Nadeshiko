import { type CatchUpChoice, formatStudyDay } from '~/utils/studyWorkload';

export interface PaceItem {
  id: string;
  text: string;
  about?: string;
  /** Null is everything that waits, at once. */
  perDay: number | null;
}

/** The paces that a pile of reviews can be done at, for a menu, but for the one they have now. */
export function usePaceItems(paces: () => readonly CatchUpChoice[], now: () => number | undefined) {
  const { t, locale } = useI18n();
  const { formatNumber } = useFormat();
  const about = (doneBy: number | null) =>
    doneBy === null ? undefined : t('study.catchUp.doneBy', { date: formatStudyDay(doneBy, locale.value) });

  return computed((): PaceItem[] => [
    ...paces()
      .filter(({ perDay }) => perDay !== now())
      .map(({ perDay, doneBy }) => ({
        id: `pace-${perDay}`,
        text: t('study.catchUp.perDay', { count: formatNumber(perDay) }, perDay),
        about: about(doneBy),
        perDay,
      })),
    ...(now() === undefined
      ? []
      : [
          {
            id: 'everything',
            text: t('study.catchUp.everything'),
            about: t('study.catchUp.everythingAbout'),
            perDay: null,
          },
        ]),
  ]);
}
