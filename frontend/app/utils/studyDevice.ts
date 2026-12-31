import type { UserPreferences } from '@brigadasos/nadeshiko-sdk';

/**
 * What this browser keeps for reviewing without a connection, told apart by reader. Apart from the rest of it because
 * signing out has to clear it from any page.
 */

/** Whether an address, with its language, is of the study area. */
export const isStudyPage = (path: string): boolean => /^\/[\w-]+\/study(\/|$)/.test(path);

/** Whose cards this device keeps, and what a page has to know of them when the server cannot be asked. */
const READER_KEY = 'nd-study-offline';
/** What the start page showed the last time: see `useLastHome`. */
export const HOME_KEY = 'nd-study-home';
/** When something of what they study was last changed on this device: see `studyChanges`. */
export const CHANGED_KEY = 'nd-study-changed';
/** The caches with the cards, what they show, and the page itself. */
export const STUDY_CACHES = 'nd-study';
/** One entry per answer of a reader: see `StudyOutbox`. */
export const answersOf = (reader: number) => `nd-study-outbox:${reader}:`;
/** Answers the server has, there for the cards kept here only. */
export const SAVED = 'saved:';

interface OfflineAccount {
  userId: string;
  preferences: Pick<UserPreferences, 'mediaNameLanguage'>;
}

/** The account whose cards this device keeps, if it keeps any: enough to review, and nothing that signs anybody in. */
export function offlineAccount(): OfflineAccount | null {
  try {
    return import.meta.client
      ? (JSON.parse(localStorage.getItem(READER_KEY) ?? 'null') as OfflineAccount | null)
      : null;
  } catch {
    return null;
  }
}
export const offlineReader = (): number | null => Number(offlineAccount()?.userId) || null;

/** The mark of the page that `modules/study-offline` keeps, until the server is heard. */
const KEPT_PAGE = 'data-kept';

/** How long (ms) to wait for the server when there is another way to go on: not much for one that did not even answer
 * with the page. */
export function patienceFor(ms: number): number {
  if (!navigator.onLine) return 0;
  return document.documentElement.hasAttribute(KEPT_PAGE) ? Math.min(ms, 1_000) : ms;
}
export const serverIsBack = () => document.documentElement.removeAttribute(KEPT_PAGE);

/** Keeps cards for this account from now on. */
export function keepOfflineFor({ userId, preferences }: OfflineAccount): void {
  const { mediaNameLanguage } = preferences;
  localStorage.setItem(READER_KEY, JSON.stringify({ userId, preferences: { mediaNameLanguage } }));
}

/** Takes everything off this device but the answers still to be sent, which only ever go to whoever gave them. */
export async function forgetOfflineStudy(): Promise<void> {
  try {
    const saved = answersOf(offlineReader() ?? 0) + SAVED;
    localStorage.removeItem(READER_KEY);
    localStorage.removeItem(HOME_KEY);
    localStorage.removeItem(CHANGED_KEY);
    for (const key of Object.keys(localStorage)) if (key.startsWith(saved)) localStorage.removeItem(key);
    for (const name of await caches.keys()) if (name.startsWith(STUDY_CACHES)) await caches.delete(name);
    for (const worker of (await navigator.serviceWorker?.getRegistrations()) ?? []) {
      if (new URL(worker.scope).pathname.endsWith('/study')) await worker.unregister();
    }
  } catch {
    // A browser without these has nothing of ours in them.
  }
}
