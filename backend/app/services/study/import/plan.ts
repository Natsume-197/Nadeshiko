import { createHash } from 'node:crypto';
import {
  givenInterval,
  learnedSchedule,
  MAX_INTERVAL_DAYS,
  newSchedule,
  replayReview,
  type StudyRating,
  type StudyRules,
  type StudySchedule,
} from '@brigadasos/nadeshiko-shared/study';
import { studyDayOf, studyDayStart } from '@brigadasos/nadeshiko-shared/studyDay';
import type { ImportedCard } from '@brigadasos/nadeshiko-shared/studyImport';
import { stateCode, type StudyCardRow } from '../cards';
import { RATING_RESTART } from '../reviews';

/**
 * Joins what the reader did with a word in other apps to what they did with it here. Nothing here changes: an import
 * only adds the answers that are missing, and only the last one of all says when the card comes back.
 */

/** Something in a card's history: an answer, or a start over with the days it started with (`RATING_RESTART`). */
interface HistoryEvent {
  id: string;
  at: number;
  rating: number;
  /** Days when positive, seconds when negative, 0 when nobody says. */
  interval: number;
}

/** One already in the reader's history. */
export interface StoredEvent extends HistoryEvent {
  /** The reader took it back, so it does not count, and it must not come in again. */
  undone: boolean;
}

/** One that comes in. */
export interface AddedEvent extends HistoryEvent {
  ms: number;
  segment: string | null;
  origin: string;
  stateBefore: number;
}

/** Answers closer than this are the same one, written down by two apps. */
const SAME_ANSWER_MS = 1_000;
/** Answers an import leaves a card with at most: `MAX_CARD_ANSWERS`, with room for the ones to come. */
const MAX_JOINED = 4_000;

/** One on its way to a card's history. */
export interface JoinedEvent extends AddedEvent {
  /** The card of the file it comes from; null when it was here. */
  from: ImportedCard | null;
  undone: boolean;
  /** The card was started over later in the same history, so it no longer counts there. */
  past: boolean;
}

/** Always the same id for the same answer of a word, so a file brought in again adds nothing. */
function stableId(...parts: ReadonlyArray<string | number>): string {
  const hex = createHash('sha256').update(parts.join('|')).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/** The history of a card of the file, for the word with this key. One that comes without answers starts learned, on the
 * day its dates speak of. */
export function historyOf(key: string, card: ImportedCard, rules: StudyRules, now: number): JoinedEvent[] {
  const event = (at: number, rating: number, interval: number, id?: string | null): JoinedEvent => ({
    id: id ?? stableId(key, at, rating),
    at,
    rating,
    interval,
    ms: 0,
    segment: null,
    origin: 'import',
    stateBefore: 0,
    from: card,
    undone: false,
    past: false,
  });
  const events = new Map<string, JoinedEvent>();
  for (const [at, rating, ms, interval, id, segment = null, origin = 'import'] of card.reviews ?? []) {
    const answer = { ...event(at, rating, interval, id), ms, segment, origin };
    events.set(answer.id, answer);
  }
  const last = [...events.values()].at(-1);
  if (card.state === 'new') {
    // Not every app writes down that a card was started over, but this one was.
    if (last && !isRestart(last)) return [...events.values(), event(last.at + SAME_ANSWER_MS, RATING_RESTART, 0)];
  } else if (!last && card.days) {
    const today = studyDayOf(now, rules.timeZone, rules.dayStartHour);
    const due = card.dueAt ? studyDayOf(card.dueAt, rules.timeZone, rules.dayStartHour) : today + card.days;
    const seen = Math.min(today, due - card.days);
    const at = Math.min(now, studyDayStart(seen, rules.timeZone, rules.dayStartHour));
    return [event(at, RATING_RESTART, due - seen, stableId(key, 'learned', card.dueAt ?? 0, card.days))];
  }
  return [...events.values()];
}

const isRestart = (event: HistoryEvent): boolean => event.rating === RATING_RESTART && event.interval <= 0;

/** Adds a history to the ones joined so far and returns its events, with the ones that were there already as they are
 * there. */
function addHistory(joined: JoinedEvent[], events: readonly JoinedEvent[]): Set<JoinedEvent> {
  const others = new Map(joined.map((event) => [event.id, event]));
  const own = new Set<JoinedEvent>();
  const take = (event: JoinedEvent) => {
    others.delete(event.id);
    own.add(event);
  };
  const missing = events.filter((event) => {
    const same = others.get(event.id);
    if (same) take(same);
    return !same;
  });
  for (const event of missing) {
    let same: JoinedEvent | undefined;
    let gap = SAME_ANSWER_MS;
    for (const other of others.values()) {
      const apart = Math.abs(other.at - event.at);
      if (apart < gap && (other.rating === RATING_RESTART) === (event.rating === RATING_RESTART)) {
        same = other;
        gap = apart;
      }
    }
    if (same) take(same);
    else {
      own.add(event);
      joined.push(event);
    }
  }
  markPast(own);
  return own;
}

function markPast(history: ReadonlySet<JoinedEvent>): void {
  const restarts = [...history].filter((event) => event.rating === RATING_RESTART && !event.undone);
  const start = Math.max(...restarts.map((event) => event.at));
  for (const event of history) event.past ||= event.at < start;
}

/** What the last answer of all gave, by the date its card has in the file. */
function intervalByDate(event: JoinedEvent, card: ImportedCard, rules: StudyRules): number {
  // Our own backup says in every answer what it gave.
  if (card.key && event.interval !== 0) return event.interval;
  if (card.state === 'learning' && card.dueAt && event.rating !== RATING_RESTART) {
    return -Math.max(1, Math.round((card.dueAt - event.at) / 1000));
  }
  if (card.state !== 'review' || isRestart(event)) return event.interval;
  const day = (ms: number) => studyDayOf(ms, rules.timeZone, rules.dayStartHour);
  const days = card.dueAt ? day(card.dueAt) - day(event.at) : card.days;
  return days === undefined ? event.interval : Math.min(MAX_INTERVAL_DAYS, Math.max(1, days));
}

/**
 * The answers to add to a card so that it has its whole history, and where that leaves it. `here` is what it has, and
 * `coming` the histories of the cards of the file for the same word.
 */
export function joinHistories(
  key: string,
  here: readonly StoredEvent[],
  coming: ReadonlyArray<readonly JoinedEvent[]>,
  rules: StudyRules,
  now: number,
): { added: AddedEvent[]; schedule: StudySchedule } {
  const joined: JoinedEvent[] = here.map((event) => ({
    ...event,
    ms: 0,
    segment: null,
    origin: '',
    stateBefore: 0,
    from: null,
    past: false,
  }));
  markPast(new Set(joined));
  const histories = coming.map((history) => addHistory(joined, history));

  // A card started over in one place must not erase what the reader learned of the word in another.
  const erases = (restart: JoinedEvent) => {
    const own = histories.find((history) => history.has(restart));
    return joined.some(
      (event) =>
        !own?.has(event) &&
        !event.undone &&
        !event.past &&
        event.at < restart.at &&
        (event.rating > 0 || (event.interval > 0 && isRestart(restart))),
    );
  };
  let events = joined
    .filter((event) => !event.undone && !(event.from && event.rating === RATING_RESTART && erases(event)))
    // At the same moment, what comes in goes before what was here, which does not move.
    .sort((a, b) => a.at - b.at || Number(!a.from) - Number(!b.from));
  let extra = events.length - MAX_JOINED;
  if (extra > 0) events = events.filter((event) => !event.from || extra-- <= 0);

  // Each at its own moment and none in the future, so that the order is the same whenever they are read again.
  let next = now + 1;
  for (const event of events.toReversed()) {
    if (event.from) event.at = Math.min(event.at, next - 1);
    next = event.at;
  }
  const last = events.at(-1);
  if (last?.from) last.interval = intervalByDate(last, last.from, rules);

  let schedule = newSchedule(now);
  const added: AddedEvent[] = [];
  for (const event of events) {
    const stateBefore = stateCode(schedule.state);
    if (event.rating === RATING_RESTART) {
      schedule = event.interval > 0 ? learnedSchedule(event.interval, event.at, rules) : newSchedule(now);
    } else {
      const review = { rating: event.rating as StudyRating, reviewedAt: event.at, interval: event.interval };
      schedule = replayReview(schedule, review, { rules, seed: key });
    }
    if (!event.from) continue;
    const { id, at, rating, ms, segment, origin } = event;
    added.push({
      id,
      at,
      rating,
      ms,
      segment,
      origin,
      stateBefore,
      interval: event.interval || givenInterval(schedule),
    });
  }
  return { added, schedule };
}

/** A card whose last answer is still the last one keeps its date, also when its history does not say it: the reader put
 * it off, or their clock was another one then. */
export function keepDate(row: Pick<StudyCardRow, 'due_at' | 'last_review_at'>, schedule: StudySchedule): StudySchedule {
  const same = schedule.lastReviewAt === (row.last_review_at?.getTime() ?? null);
  return same ? { ...schedule, dueAt: row.due_at.getTime() } : schedule;
}
