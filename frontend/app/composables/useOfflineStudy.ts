import { reportError } from '~/utils/reportError';
import { studyApi } from '~/utils/study';
import { forgetOfflineStudy, keepOfflineFor, offlineReader } from '~/utils/studyDevice';
import {
  keepLook,
  keepMedia,
  keepOfflinePage,
  keptBytes,
  loadPlan,
  type OfflinePlan,
  savePlan,
} from '~/utils/studyOffline';
import { deliverInTurn, StudyOutbox } from '~/utils/studyQueue';
import { glossLanguageFor } from '~/utils/wordCard';

interface Kept {
  cards: number;
  /** The last study day they are for. */
  until: number;
  bytes: number;
}

/** One at a time: two would drop each other's downloads. */
let working: Promise<void> | null = null;

/** The cards this device keeps for when there is no connection. The switch is the device's, not the account's. */
export function useOfflineStudy() {
  const account = userStore();
  const { locale } = useI18n();
  const localePath = useLocalePath();

  const status = useState<'off' | 'saving' | 'ready' | 'failed'>('nd-study-offline', () => 'off');
  const kept = useState<Kept | null>('nd-study-offline-kept', () => null);
  /** Cards of `kept` with their pictures and sound here, while they come. */
  const whole = useState<number>('nd-study-offline-whole', () => 0);

  const reader = () => Number(account.userId);

  /** Counts what it takes up, which reads all of it, unless that is known. */
  async function describe(plan: OfflinePlan, known?: number): Promise<void> {
    const bytes = known ?? (await keptBytes(plan.reader));
    kept.value = { cards: plan.cards.length, until: plan.days.at(-1)?.day ?? plan.today, bytes };
  }

  async function bring(id: number, seen: string | undefined): Promise<void> {
    const { userId, preferences } = account;
    if (userId) keepOfflineFor({ userId, preferences });
    const outbox = new StudyOutbox(id);
    const plan = await loadPlan();
    if (plan) await describe(plan);
    // The cards that come have to know of every answer given here.
    await deliverInTurn(outbox);
    const given = outbox.given().map((answer) => answer.clientId);
    const language = glossLanguageFor(locale.value);
    if (!seen || plan?.seen !== seen || plan.locale !== language || given.length > 0) {
      status.value = 'saving';
      const ahead = await studyApi.ahead(language, id);
      if (offlineReader() !== id) return;
      const next = { ...ahead, reader: id, locale: language, clock: ahead.now - Date.now(), seen };
      await savePlan(next);
      outbox.settle(given);
      whole.value = 0;
      await describe(next, kept.value?.bytes);
      await keepMedia(next, (count) => {
        whole.value = count;
      });
      await describe(next);
    }
    await keepLook(id);
    await keepOfflinePage(localePath('/study'));
    status.value = 'ready';
  }

  /**
   * Brings the cards of the next days again, on a device that keeps them. With what the reader has `seen` of their
   * reviews and settings, only if any of it changed since the last time.
   */
  function refresh(seen?: string): Promise<void> {
    const id = reader();
    const owner = offlineReader();
    if (!owner || !id || account.isImpersonating) return Promise.resolve();
    // Somebody else's, who left without signing out.
    if (owner !== id) return clear();
    working ??= bring(id, seen)
      .catch((error) => {
        // What was here still is.
        status.value = kept.value && !navigator.onLine ? 'ready' : 'failed';
        if (navigator.onLine) reportError('study:offline-failed', error);
      })
      .finally(async () => {
        working = null;
        // They signed out or turned it off meanwhile.
        if (offlineReader() !== id) await clear();
      });
    return working;
  }

  async function clear(): Promise<void> {
    await forgetOfflineStudy();
    status.value = 'off';
    kept.value = null;
  }

  /** What this device has, for the page that shows it. */
  async function look(): Promise<void> {
    if (working || !offlineReader() || offlineReader() !== reader()) return;
    const plan = await loadPlan();
    // The browser may have let go of it.
    if (!plan) return refresh();
    await describe(plan);
    status.value = 'ready';
  }

  async function turnOn(): Promise<void> {
    const { userId, preferences } = account;
    if (!userId) return;
    keepOfflineFor({ userId, preferences });
    // The browser would otherwise be free to drop all of it once the disk fills up. Whether it agrees is up to it.
    void navigator.storage?.persist?.();
    await refresh();
  }

  return { status, kept, whole, look, refresh, turnOn, turnOff: clear };
}
