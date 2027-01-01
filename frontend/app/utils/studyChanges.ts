import type { StudyHome } from '@brigadasos/nadeshiko-shared/studyApi';
import { getCurrentScope } from 'vue';
import { CHANGED_KEY } from '~/utils/studyDevice';

/**
 * What the reader changes of what they study: an answer, a word, a deck, a setting. What was read from the server before
 * does not have it, so it is not shown any more, and what is read next waits until the server has it.
 */

/** How many times this page has said so, and the changes that it is sending. */
let changes = 0;
const onTheWay = new Set<Promise<unknown>>();

/** Something was changed on this device. */
export function studyChanged(): void {
  changes += 1;
  try {
    localStorage.setItem(CHANGED_KEY, String(Date.now()));
  } catch {
    // What was read before shows for a moment, as with a change made on another device.
  }
}
/** Whether something was changed here after that moment, or is being changed now. */
export function hasChangedSince(at: number): boolean {
  if (onTheWay.size > 0) return true;
  try {
    return Number(localStorage.getItem(CHANGED_KEY)) > at;
  } catch {
    return false;
  }
}

/**
 * For what a page reads and the next one shows too. It is called when it asks, and gives what tells, with the answer here,
 * whether it comes too late: the reader left that page and changed something since, as in a quick review.
 */
export function readingsOfPage(): () => () => boolean {
  const page = getCurrentScope();
  return () => {
    const before = changes;
    return () => page?.active === false && changes !== before;
  };
}

/** `$fetch`, for a request that changes something. */
export function sendChange<T = unknown>(path: string, options: Parameters<typeof $fetch>[1]): Promise<T> {
  studyChanged();
  const change = ($fetch(path, options) as Promise<T>).finally(() => {
    onTheWay.delete(change);
    studyChanged();
  });
  onTheWay.add(change);
  return change;
}

/** A page that waits for longer than this (ms) is worse than one without a change that takes its time. */
const PATIENCE_MS = 3_000;

/** Waits until the server has them. */
export async function changesDone(): Promise<void> {
  const until = Date.now() + PATIENCE_MS;
  // Another one may have been waiting for the first.
  while (onTheWay.size > 0 && Date.now() < until) {
    const late = new Promise((resolve) => setTimeout(resolve, until - Date.now()));
    await Promise.race([Promise.allSettled([...onTheWay]), late]);
  }
}

/** What `read` finds with none of them on its way. Null when something was changed meanwhile: nobody knows whether it is
 * in it. */
export async function readBetweenChanges<T>(read: () => Promise<T>): Promise<T | null> {
  await changesDone();
  if (onTheWay.size > 0) return null;
  const before = changes;
  const found = await read();
  return changes === before ? found : null;
}

/** Whoever has the start page as it is now, on this page or behind it. */
let keeper: { keep: (home: StudyHome, reader: number) => void; isWanted: () => boolean } | null = null;
/** `isWanted` tells whether they may be about to see it: working it out is most of what an answer costs the server. */
export function keepHome(keep: NonNullable<typeof keeper>['keep'], isWanted = () => true): void {
  keeper = { keep, isWanted };
}

/**
 * `sendChange` for something done to a card. When the start page is wanted, the server answers with it as it is after that,
 * which is so unless another change was on its way or came meanwhile.
 */
export async function sendDeed<T>(
  path: string,
  body: { reader: number } & Record<string, unknown>,
  options: Parameters<typeof $fetch>[1] = {},
): Promise<T> {
  const wanted = keeper?.isWanted() && onTheWay.size === 0 ? { ...body, home: true } : body;
  const sending = sendChange<T & { home?: StudyHome }>(path, { ...options, method: 'POST', body: wanted });
  const before = changes;
  const answer = await sending;
  // The end of this one counts too.
  if (answer.home && changes === before + 1) keeper?.keep(answer.home, body.reader);
  return answer;
}
