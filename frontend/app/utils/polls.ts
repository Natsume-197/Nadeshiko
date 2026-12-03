import type { Poll } from '@brigadasos/nadeshiko-sdk';

type Translate = (key: string, params?: Record<string, unknown>) => string;

/** Whole-number share of voters who picked an option; 0 while counts are hidden or nobody voted. */
export function pollPercent(voteCount: number | null, voterCount: number): number {
  if (voteCount === null || voterCount <= 0) return 0;
  return Math.round((voteCount / voterCount) * 100);
}

const MINUTE: [Intl.RelativeTimeFormatUnit, number] = ['minute', 60_000];
const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [['day', 86_400_000], ['hour', 3_600_000], MINUTE];

/** "Closes in 5 days" for an open poll with a date, "Closed" for a closed one, nothing for an open-ended one. */
export function pollClosingLabel(
  poll: Pick<Poll, 'closesAt' | 'isOpen'>,
  t: Translate,
  locale: string,
  now: number = Date.now(),
): string | null {
  if (!poll.isOpen) return t('polls.closed');
  if (!poll.closesAt) return null;
  const left = new Date(poll.closesAt).getTime() - now;
  const [unit, size] = UNITS.find(([, ms]) => left >= ms) ?? MINUTE;
  const amount = Math.max(1, Math.round(left / size));
  const relative = new Intl.RelativeTimeFormat(locale, { numeric: 'always' }).format(amount, unit);
  return t('polls.closes', { when: relative });
}

/** The polls the home page offers, newest first: open ones the reader can still vote in and has not dismissed. */
export function pendingHomePolls(polls: Poll[], dismissed: ReadonlySet<string>, signedIn: boolean): Poll[] {
  return polls.filter(
    (poll) =>
      poll.isOpen &&
      poll.myVote === null &&
      !dismissed.has(poll.id) &&
      // Patron polls only reach patrons on the home page; a signed-out reader sees the open ones and is asked to
      // sign in when they pick an option.
      (signedIn ? poll.canVote : poll.audience === 'ALL'),
  );
}

export const DISMISSED_POLLS_KEY = 'nd-dismissed-polls';

export function readDismissedPolls(storage: Pick<Storage, 'getItem'> | null): Set<string> {
  try {
    const parsed: unknown = JSON.parse(storage?.getItem(DISMISSED_POLLS_KEY) ?? '[]');
    return new Set(Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : []);
  } catch {
    return new Set();
  }
}

/** Keep the last 50 dismissed ids: enough for every poll a reader will see, without growing for ever. */
export function writeDismissedPolls(storage: Pick<Storage, 'setItem'> | null, ids: Set<string>): void {
  try {
    storage?.setItem(DISMISSED_POLLS_KEY, JSON.stringify([...ids].slice(-50)));
  } catch {
    // Private mode or blocked storage: the poll simply comes back on the next visit.
  }
}
