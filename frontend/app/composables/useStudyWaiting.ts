import { STUDY_API, studyApi, type StudyGlance } from '~/utils/study';
import { hasChangedSince, readBetweenChanges } from '~/utils/studyChanges';

const FRESH_FOR_MS = 10 * 60_000;
/** The page does not wait for it any longer than this on the server. It usually takes some 20 ms. */
const SERVER_PATIENCE_MS = 300;

/**
 * What waits for the reader today, for the pages that are not of the study area. Null while it is not known and for who
 * does not study. It only informs, so nobody hears of it when it can't be read.
 */
export function useStudyWaiting() {
  const account = userStore();
  const waiting = useState<StudyGlance | null>('nd-study-waiting', () => null);
  const readFor = useState<{ reader: string | null; at: number } | null>('nd-study-waiting-for', () => null);

  /**
   * The page comes from the server with it, so that nothing moves when it is there. Without an answer in time the browser
   * asks, and it shows then. The server goes by the time zone that the reader has in their settings. For
   * `onServerPrefetch`, in each part of the page that shows it: it is asked once.
   */
  const event = import.meta.server ? useRequestEvent() : undefined;
  const requestFetch = import.meta.server ? useRequestFetch() : undefined;
  async function prepare(): Promise<void> {
    const reader = account.isLoggedIn ? account.userId : null;
    if (!event || !requestFetch || !reader) return;
    event.context.studyWaiting ??= (async () => {
      const asked = requestFetch<{ waiting: StudyGlance | null }>(`${STUDY_API}/waiting`, { retry: false }).catch(
        () => null,
      );
      // Not with `timeout`, which does not stop a request that the server makes to itself.
      const late = new Promise<null>((resolve) => setTimeout(resolve, SERVER_PATIENCE_MS, null));
      const answer = await Promise.race([asked, late]);
      if (!answer) return;
      waiting.value = answer.waiting;
      readFor.value = { reader, at: Date.now() };
    })();
    await event.context.studyWaiting;
  }

  /** Only when it may be another by now: the header has the link on every page. */
  async function load(): Promise<void> {
    const reader = account.isLoggedIn ? account.userId : null;
    // The clock of the server may be ahead of this one, and then what is done here next would seem to come before.
    if (readFor.value && readFor.value.at > Date.now()) readFor.value = { ...readFor.value, at: Date.now() };
    const known = readFor.value;
    const isFresh = known && Date.now() - known.at < FRESH_FOR_MS && !hasChangedSince(known.at);
    if (isFresh && known.reader === reader) return;
    if (known?.reader !== reader) waiting.value = null;
    readFor.value = { reader, at: Date.now() };
    if (!reader) return;
    // Without the answers that are on their way it would go back to what it was before them.
    const answer = await readBetweenChanges(() => studyApi.waiting()).catch(() => null);
    if (answer && account.userId === reader) waiting.value = answer.waiting;
  }

  /** What the study area shows, for the header to say the same at once. */
  function tell(now: Omit<StudyGlance, 'picture'> | null): void {
    waiting.value = now && { picture: null, ...waiting.value, ...now };
  }

  return { waiting, prepare, load, tell };
}
