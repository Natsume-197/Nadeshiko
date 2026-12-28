import { handleApiError } from '~/utils/apiError';
import { useToastInfo } from '~/utils/toast';

/** The last thing that the reader did in a session. */
export interface LastDone {
  /** The word of its card, unless it is one of their Anki. */
  word?: string;
  /** False when it can't be: their Anki has that answer already. */
  takeBack: () => Promise<boolean>;
}

/** The way back from the last card, which ends its session: the start page has the "Undo" that was there. */
export function useSessionUndo() {
  const account = userStore();
  const { t } = useI18n();
  const left = useState<(LastDone & { path: string; reader: string | null }) | null>('nd-study-last', () => null);
  const last = computed(() => (left.value?.reader === account.userId ? left.value : null));

  /** `path`: the address of that session. */
  function keep(done: LastDone | null, path: string): void {
    left.value = done && { ...done, path, reader: account.userId };
  }

  /** Where that card waits again. Null when it does not, and the reader has been told why. */
  async function undo(): Promise<string | null> {
    const done = last.value;
    if (!done) return null;
    left.value = null;
    try {
      if (await done.takeBack()) return done.path;
      useToastInfo(t('ankiDeck.review.tooLate'));
    } catch (error) {
      handleApiError('study:undo-failed', error);
    }
    return null;
  }

  return { last, keep, undo };
}
