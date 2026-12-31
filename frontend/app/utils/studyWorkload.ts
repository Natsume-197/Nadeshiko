import { deviceTimeZone, STUDY_API, type StudySettings } from '~/utils/study';
import { sendChange } from '~/utils/studyChanges';
import type { CatchUpPlan, MovedDates } from '@brigadasos/nadeshiko-shared/studyApi';

export type { CatchUpChoice, CatchUpPlan, MovedDates } from '@brigadasos/nadeshiko-shared/studyApi';

export { offersCatchUp } from '@brigadasos/nadeshiko-shared/study';

/** Keeping the daily amount bearable: coming back after a break, and moving dates to new settings. */

export const workloadApi = {
  catchUp: () => $fetch<CatchUpPlan>(`${STUDY_API}/catch-up`, { query: { timeZone: deviceTimeZone() } }),
  /** Under the settings on the screen, which may still be on their way to be saved. */
  previewDates: ({ retention, options: { weekdayLoad } }: StudySettings, reader: number) =>
    $fetch<MovedDates>(`${STUDY_API}/dates/preview`, {
      method: 'POST',
      body: { settings: { retention, options: { weekdayLoad } }, reader },
    }),
  /** `batch` is what takes it back; null when there was nothing to move. */
  moveDates: (reader: number) =>
    sendChange<MovedDates & { batch: string | null }>(`${STUDY_API}/dates`, { method: 'POST', body: { reader } }),
  undoDates: (batch: string, reader: number) =>
    sendChange<{ cards: number }>(`${STUDY_API}/dates/${batch}/undo`, { method: 'POST', body: { reader } }),
};

/** The days of the week that have fewer reviews than the rest, or none, from Monday on: "Sat, Sun". */
export function easyDayNames(weekdayLoad: readonly number[], locale: string): string {
  const name = new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' });
  return (
    [1, 2, 3, 4, 5, 6, 0]
      .filter((day) => (weekdayLoad[day] ?? 1) < 1)
      // From a Sunday, which is where they begin to be counted.
      .map((day) => name.format(Date.UTC(2026, 0, 4 + day)))
      .join(', ')
  );
}

/** "8 January", for a study day. */
export function formatStudyDay(day: number, locale: string): string {
  return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(day * 86_400_000);
}
