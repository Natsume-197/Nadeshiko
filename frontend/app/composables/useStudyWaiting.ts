import { studyApi, type StudyGlance } from '~/utils/study';
import { hasChangedSince, readBetweenChanges } from '~/utils/studyChanges';

const FRESH_FOR_MS = 10 * 60_000;

/**
 * What waits for the reader today, for the pages that are not of the study area. Null while it is not known and for who
 * does not study. It only informs, so nobody hears of it when it can't be read.
 */
export function useStudyWaiting() {
  const account = userStore();
  const waiting = useState<StudyGlance | null>('nd-study-waiting', () => null);
  const readFor = useState<{ reader: string | null; at: number } | null>('nd-study-waiting-for', () => null);

  /** Only when it may be another by now: the header has the link on every page. */
  async function load(): Promise<void> {
    const reader = account.isLoggedIn ? account.userId : null;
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

  return { waiting, load, tell };
}
