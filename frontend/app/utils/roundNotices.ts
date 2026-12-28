/** The notices of this device for when a round opens. It has to have a page of the site open somewhere, and each device
 * asks for its own permission, so none of it is in the account. */

const NEXT_KEY = 'nd-study-rounds';
const WANTED_KEY = 'nd-study-round-notices';

interface NextRounds {
  reader: number;
  /** When they open, on the clock of this device. */
  opens: number[];
}

/** A phone only takes notices from an app or a service worker: asking for permission there would be for nothing. */
export const canNotify = (): boolean =>
  import.meta.client && 'Notification' in window && !/Android|iPhone|iPad|Mobile/i.test(navigator.userAgent);

export const wantsNotices = (): boolean =>
  canNotify() && Notification.permission === 'granted' && localStorage.getItem(WANTED_KEY) === '1';

/** Turns them on, once the browser is allowed to, or off. Says how they are left. */
export async function setNotices(on: boolean): Promise<boolean> {
  if (!canNotify()) return false;
  const isOn = on && (await Notification.requestPermission()) === 'granted';
  if (isOn) localStorage.setItem(WANTED_KEY, '1');
  else localStorage.removeItem(WANTED_KEY);
  return isOn;
}

export const tellRounds = (reader: number, opens: number[]): void =>
  localStorage.setItem(NEXT_KEY, JSON.stringify({ reader, opens } satisfies NextRounds));
export const forgetRounds = (): void => localStorage.removeItem(NEXT_KEY);

/** Later than this, whoever comes back sees it in the page. */
const LATE_MS = 5 * 60_000;

/** Whether a round of this reader has just opened. Only one of the pages that are open is told. */
export function takeOpened(reader: number, now = Date.now()): boolean {
  const saved = localStorage.getItem(NEXT_KEY);
  if (!saved) return false;
  try {
    const next = JSON.parse(saved) as NextRounds;
    const opened = next.opens.filter((at) => at <= now);
    if (next.reader !== reader) return false;
    if (opened.length === 0) return false;
    const opens = next.opens.filter((at) => at > now);
    if (opens.length > 0) tellRounds(reader, opens);
    else forgetRounds();
    return now - Math.max(...opened) <= LATE_MS;
  } catch {
    forgetRounds();
    return false;
  }
}
