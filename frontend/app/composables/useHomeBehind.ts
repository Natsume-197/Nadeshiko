import type { StudyHome } from '@brigadasos/nadeshiko-shared/studyApi';
import { studyApi } from '~/utils/study';
import { keepHome, readBetweenChanges } from '~/utils/studyChanges';
import { glanceOf } from '~/utils/studyDecks';

/**
 * The start page, from a review. Whoever goes back finds how their cards are now, as in Anki, and nothing changes then. The
 * server says how it is after what is done there, or taken back, while it `isWanted`: they may be about to go. With each
 * answer of everybody it was most of its work, for a page that nobody saw.
 */
export function useHomeBehind(
  { settings, summary, calendar, readAt, isCurrent }: ReturnType<typeof useStudy>,
  isWanted = () => true,
) {
  const account = userStore();
  const { cardOrigin } = useRuntimeConfig().public;
  const { state, known, decks } = useKnownAnkiDeck();
  const { tell } = useStudyWaiting();

  function show(home: StudyHome, reader: number): void {
    if (Number(account.userId) !== reader) return;
    settings.value = home.settings;
    summary.value = home.summary;
    calendar.value = home.calendar;
    // Without a place for their files there is nowhere to show its cards.
    if (cardOrigin) state.value = { ...home.anki, reader: account.userId };
    tell(glanceOf(home.summary, decks.value));
    readAt.value = Date.now();
  }
  let isGone = false;
  onBeforeUnmount(() => {
    isGone = true;
  });
  onMounted(() => keepHome(show, () => isGone || isWanted()));

  /** It has all that was done here. */
  const isReady = () => summary.value !== null && isCurrent();

  /** The same once it has. Not every answer says it: nobody wanted it, two went at once, or something else was changed
   * after it. */
  async function ready(): Promise<Pick<StudyHome, 'summary'> & { anki: StudyHome['anki'] | null }> {
    const reader = Number(account.userId);
    const home = isReady() ? null : await readBetweenChanges(() => studyApi.home());
    if (home) show(home, reader);
    if (!summary.value || !isReady()) throw new Error('Something done here is still on its way');
    return { summary: summary.value, anki: known.value };
  }

  return { isReady, ready };
}
