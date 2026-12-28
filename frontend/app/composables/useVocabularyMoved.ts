import { hasVocabularyProfile, type VocabularyOverview } from '~/composables/useVocabulary';

/** How long the notice stays after the reader's first visit since the move, unless they close it first. */
const NOTICE_DAYS = 42;
const DAY_MS = 86_400_000;
const STORAGE_KEY = 'nd-vocabulary-moved';

/** What this browser knows of a reader and the notice. `since` is null for whoever had nothing in Vocabulary: they
 * never looked for it in the Tools menu, so they are not told that it left. */
interface NoticeState {
  user: string;
  since: number | null;
  closed?: true;
}

function read(user: string): NoticeState | null {
  try {
    const value = JSON.parse(localStorage.getItem(`${STORAGE_KEY}:${user}`) ?? 'null') as NoticeState | null;
    return value?.user === user ? value : null;
  } catch {
    return null;
  }
}

/** The notice in the Tools menu, where Vocabulary was, which says that it is now My vocabulary in the profile menu. */
export function useVocabularyMoved() {
  const account = userStore();
  const { overview } = useVocabulary();
  const state = useState<NoticeState | null>('nd-vocabulary-moved', () => null);

  const shown = computed(() => {
    const known = state.value;
    if (!known || known.user !== account.userId || known.since === null || known.closed) return false;
    return Date.now() - known.since < NOTICE_DAYS * DAY_MS;
  });

  function keep(value: NoticeState) {
    state.value = value;
    try {
      localStorage.setItem(`${STORAGE_KEY}:${value.user}`, JSON.stringify(value));
    } catch {
      // Without storage it lasts as long as the visit.
    }
  }

  let asking: Promise<void> | null = null;
  /** Finds out once per browser whether the reader had a vocabulary; after that it is only read. */
  function check(): Promise<void> {
    const user = account.userId;
    if (!import.meta.client || !account.isLoggedIn || !user || state.value?.user === user) return Promise.resolve();
    const stored = read(user);
    if (stored) {
      state.value = stored;
      return Promise.resolve();
    }
    asking ??= (async () => {
      try {
        // Not through loadOverview, which also refreshes their Anki: the header has no reason to start that.
        const profile = overview.value ?? (await $fetch<VocabularyOverview>('/v1/user/vocabulary'));
        if (account.userId === user) keep({ user, since: hasVocabularyProfile(profile) ? Date.now() : null });
      } catch {
        // Asked again on the next page.
      } finally {
        asking = null;
      }
    })();
    return asking;
  }

  function close() {
    if (state.value) keep({ ...state.value, closed: true });
  }

  return { shown, check, close };
}
