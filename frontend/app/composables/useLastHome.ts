import type { AnkiDeckState } from '@brigadasos/nadeshiko-shared/ankiDeck';
import { isOfToday, type StudySettings, type StudySummary } from '~/utils/study';
import { hasChangedSince } from '~/utils/studyChanges';
import { HOME_KEY } from '~/utils/studyDevice';
import type { StudyCalendar } from '~/utils/studyStats';

/** All that the start page shows. */
interface Home {
  reader: string;
  /** Of the site: the next one may expect something else in here. */
  build: string;
  settings: StudySettings;
  summary: StudySummary;
  readAt: number;
  calendar: StudyCalendar | null;
  anki: AnkiDeckState | null;
}

function lastHome(): Home | null {
  try {
    return JSON.parse(localStorage.getItem(HOME_KEY) ?? 'null');
  } catch {
    return null;
  }
}

/**
 * What the start page showed the last time on this device: it opens with that, and what the server says takes its place.
 * Of another day it has the decks, but not how many cards there are today. Nor has it once anything was changed here, but
 * for what was done in a review, which leaves it as it is after that (`useHomeBehind`).
 */
export function useLastHome({
  settings,
  summary,
  readAt,
  isCurrent,
  calendar,
}: Pick<ReturnType<typeof useStudy>, 'settings' | 'summary' | 'readAt' | 'isCurrent' | 'calendar'>) {
  const account = userStore();
  const build = useRuntimeConfig().app.buildId;
  const { state: anki } = useKnownAnkiDeck();
  const rounds = useKnownRounds();

  /** What shows is from the last time: the server has not said how it is now. */
  const isShown = ref(false);
  /** The numbers are from before something that was done here. */
  const isBehind = ref(false);
  const isOfThisDay = () => !settings.value || !summary.value || isOfToday(summary.value, settings.value);
  /** How many cards there are now is not known: it was another day, or something was done since. */
  const isOld = computed(() => isBehind.value || (isShown.value && !isOfThisDay()));

  function show(): void {
    if (!settings.value || !summary.value || !isCurrent()) {
      const last = lastHome();
      // Another tab may have it as it is now.
      if (last?.reader === account.userId && last.build === build && !hasChangedSince(last.readAt)) {
        settings.value = last.settings;
        summary.value = last.summary;
        readAt.value = last.readAt;
        calendar.value = last.calendar;
        anki.value = last.anki && { ...last.anki, reader: last.reader };
        isShown.value = true;
      }
    }
    if (!settings.value || !summary.value) return;
    isBehind.value = !isCurrent();
    if (!isBehind.value && isOfThisDay()) return;
    calendar.value = null;
    rounds.value = null;
    if (isOfThisDay()) return;
    // In a tab that was left open too.
    isShown.value = true;
    anki.value = null;
  }

  /** For the next time. */
  function keep(): void {
    const { userId: reader, isImpersonating } = account;
    if (!reader || isImpersonating || !settings.value || !summary.value) return;
    const home: Home = {
      reader,
      build,
      settings: settings.value,
      summary: summary.value,
      readAt: readAt.value,
      calendar: calendar.value,
      anki: anki.value,
    };
    try {
      localStorage.setItem(HOME_KEY, JSON.stringify(home));
    } catch {
      // It opens as if it were the first time.
    }
  }

  return { isShown, isBehind, isOld, show, keep };
}
