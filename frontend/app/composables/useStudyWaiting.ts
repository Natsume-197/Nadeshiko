import { studyApi, type StudyGlance } from '~/utils/study';

const FRESH_FOR_MS = 10 * 60_000;
/** The header has the link twice, one for phones, and both ask at the same time. */
const JUST_ASKED_MS = 1_000;

/**
 * What waits for the reader today, for the pages that are not of the study area. Null while it is not known and for who
 * does not study. It only informs, so nobody hears of it when it can't be read.
 */
export function useStudyWaiting() {
  const account = userStore();
  const waiting = useState<StudyGlance | null>('nd-study-waiting', () => null);
  const readFor = useState<{ reader: string | null; at: number } | null>('nd-study-waiting-for', () => null);

  /** `again` when the reader may have studied since. */
  async function load(again = false): Promise<void> {
    const reader = account.isLoggedIn ? account.userId : null;
    const known = readFor.value;
    if (known?.reader === reader && Date.now() - known.at < (again ? JUST_ASKED_MS : FRESH_FOR_MS)) return;
    if (known?.reader !== reader) waiting.value = null;
    readFor.value = { reader, at: Date.now() };
    if (!reader) return;
    const answer = await studyApi.waiting().catch(() => null);
    if (answer && account.userId === reader) waiting.value = answer.waiting;
  }

  return { waiting, load };
}
