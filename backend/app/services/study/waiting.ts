import type { DataSource } from 'typeorm';
import { countsEachAnswer } from '@brigadasos/nadeshiko-shared/study';
import { dailyNew, type StudyCounts } from '@brigadasos/nadeshiko-shared/studyApi';
import { comesUp } from './cards';
import { type ByDeck, byDeck, type DeckRow } from './decks';
import { byEarLeft, inTurn, otherToday } from './listening';
import { extraLeftOf, newLeftOf, type StudySettings, startOfDay, todayOf } from './settings';
import { TAKEN_IN_ANKI } from './theirAnki';

/** What waits for a reader today, in each of their decks and in all. */

/** When today began, when tomorrow begins and when it ends. */
export function daysOf(settings: StudySettings): [string, string, string] {
  const today = todayOf(settings);
  return [startOfDay(settings, today), startOfDay(settings, today + 1), startOfDay(settings, today + 2)];
}

/** The reviews of tomorrow that can be brought forward. Not the ones answered today, which would come round again and
 * again, nor the other card of such a word, nor one that the reader put off with "Not today": by its interval, its day
 * has come. */
export const isEarly = (today: string, tomorrow: string, end: string) =>
  `(state = 2 AND due_at >= ${tomorrow} AND due_at < ${end} AND last_review_at < ${today}
    AND last_review_at + interval_days * interval '24 hours' >= ${tomorrow} AND NOT ${otherToday(today)})`;

const NOTHING = {
  /** Reviews whose day has come. */
  reviews: 0,
  /** Learning cards whose minutes are up. */
  learning: 0,
  /** Learning cards that come back later today. */
  later: 0,
  /** The ones failed that come back today. */
  relearning: 0,
  /** Words saved by hand that wait for their first review, and all the ones on a card without one. */
  saved: 0,
  unstarted: 0,
  /** The same by ear: the ones made by hand that wait, and the ones begun today. */
  earSaved: 0,
  earDone: 0,
  /** Of a word with both cards due, only the one to read comes. */
  reviewsTomorrow: 0,
  learningTomorrow: 0,
  /** Reviews of tomorrow that can be brought forward. */
  early: 0,
  /** Words learned before that were reviewed on this study day, and the answers it took: more, when some were failed. */
  reviewed: 0,
  answered: 0,
  /** Words met for the first time today. */
  newDone: 0,
  /** Cards answered today that do not come back until another day. */
  finished: 0,
};
/** What waits, before any limit, and what is done today. */
export type Waiting = typeof NOTHING;

const sumOf = (parts: Iterable<Waiting>): Waiting => {
  const sum = { ...NOTHING };
  for (const part of parts) {
    for (const key of Object.keys(sum) as Array<keyof Waiting>) sum[key] += part[key];
  }
  return sum;
};

export interface WaitingCards {
  all: Waiting;
  /** What waits in a deck, or in none. */
  of: (deckId: number | null) => Waiting;
  /** The decks with something in them. Null is for the cards of none. */
  decks: ReadonlyArray<number | null>;
}

type DeckPart<K extends keyof Waiting> = Pick<Waiting, K> & { deck: number | null };
type DoneKey = 'reviewed' | 'answered' | 'newDone' | 'earDone' | 'finished';

export async function waitingCards(db: DataSource, userId: number, settings: StudySettings): Promise<WaitingCards> {
  const days = daysOf(settings);
  const turn = inTurn('$2');
  const [waiting, done] = await Promise.all([
    db.query(
      `SELECT deck_id AS deck,
              count(*) FILTER (WHERE state = 2 AND due_at <= now() AND ${turn})::int AS reviews,
              count(*) FILTER (WHERE state IN (1, 3) AND due_at <= now() AND ${turn})::int AS learning,
              count(*) FILTER (WHERE state IN (1, 3) AND due_at > now() AND due_at < $3 AND ${turn})::int AS later,
              count(*) FILTER (WHERE state = 3 AND due_at < $3 AND ${turn})::int AS relearning,
              count(*) FILTER (WHERE kind <> 1 AND state = 0 AND due_at <= now())::int AS saved,
              count(*) FILTER (WHERE kind <> 1 AND state = 0)::int AS unstarted,
              count(*) FILTER (WHERE kind = 1 AND state = 0 AND due_at <= now() AND ${turn})::int AS "earSaved",
              count(DISTINCT word_id)
                FILTER (WHERE state = 2 AND due_at < $4 AND (due_at >= $3 OR due_at <= now() AND NOT ${turn}))::int
                AS "reviewsTomorrow",
              count(*) FILTER (WHERE state IN (1, 3) AND due_at < $4 AND (due_at >= $3 OR NOT ${turn}))::int
                AS "learningTomorrow",
              count(DISTINCT word_id)
                FILTER (WHERE ${isEarly('$2::timestamptz', '$3::timestamptz', '$4::timestamptz')})::int AS early
         FROM "StudyCard" c
        WHERE user_id = $1 AND ${comesUp(settings)}
        GROUP BY deck_id`,
      [userId, ...days],
    ) as Promise<Array<DeckPart<Exclude<keyof Waiting, DoneKey>>>>,
    db.query(
      `SELECT c.deck_id AS deck, count(DISTINCT card_id) FILTER (WHERE state_before = 2)::int AS reviewed,
              count(*) FILTER (WHERE state_before IN (2, 3))::int AS answered,
              count(DISTINCT card_id) FILTER (WHERE state_before = 0 AND c.kind <> 1)::int AS "newDone",
              count(DISTINCT card_id) FILTER (WHERE state_before = 0 AND c.kind = 1)::int AS "earDone",
              count(DISTINCT card_id) FILTER (WHERE r.forgotten_at IS NULL
                AND NOT (c.state <> 2 AND c.due_at < $3 AND ${comesUp(settings)}))::int AS finished
         FROM "StudyReview" r JOIN "StudyCard" c ON c.id = r.card_id
        WHERE r.user_id = $1 AND reviewed_at >= $2 AND undone_at IS NULL AND rating > 0 AND NOT ${TAKEN_IN_ANKI}
        GROUP BY c.deck_id`,
      [userId, days[0], days[1]],
    ) as Promise<Array<DeckPart<DoneKey>>>,
  ]);
  const decks = new Map<number | null, Waiting>();
  for (const { deck, ...part } of [...waiting, ...done]) {
    decks.set(deck, { ...(decks.get(deck) ?? NOTHING), ...part });
  }
  return { all: sumOf(decks.values()), of: (deckId) => decks.get(deckId) ?? NOTHING, decks: [...decks.keys()] };
}

/** The most reviews of a day in a deck: the pace of a catch-up, which is of all of them together, or its own limit. Null
 * when there is none. */
export const mostReviews = ({ options: { catchUp, maxReviews } }: Pick<StudySettings, 'options'>): number | null =>
  catchUp?.perDay ?? (maxReviews || null);

type Reviewed = Pick<Waiting, 'reviewed' | 'answered' | 'relearning'>;

/** How many more reviews a study day has room for: as many as there are, or what is left of the most of a day. `today`
 * is what it has already, null for a day to come. `ahead` adds tomorrow's. */
export function roomForReviews(
  settings: Pick<StudySettings, 'options'>,
  today: Reviewed | null,
  ahead: boolean,
): number {
  const most = mostReviews(settings);
  if (most === null) return Number.POSITIVE_INFINITY;
  const { reviewed, answered, relearning } = today ?? { reviewed: 0, answered: 0, relearning: 0 };
  const taken = countsEachAnswer(settings.options) ? answered + relearning : reviewed;
  return Math.max(0, most * (ahead ? 2 : 1) - taken);
}

/** The answers that today still takes, when each one counts, for a page or a device that knows by itself which words were
 * failed and come back. Null when it has nothing to count. */
export const roomForAnswers = (
  settings: Pick<StudySettings, 'options'>,
  today: Reviewed | null,
  ahead = false,
): number | null =>
  countsEachAnswer(settings.options) ? roomForReviews(settings, today && { ...today, relearning: 0 }, ahead) : null;

/** What a reader has for today: their decks with the settings of each one, and what waits in them. */
export interface Day {
  settings: StudySettings;
  decks: readonly DeckRow[];
  by: ByDeck;
  waiting: WaitingCards;
}

export async function loadDay(
  db: DataSource,
  userId: number,
  settings: StudySettings,
  decks: readonly DeckRow[],
): Promise<Day> {
  return { settings, decks, by: byDeck(settings, decks), waiting: await waitingCards(db, userId, settings) };
}

/** The same of each deck that has something to count. */
export function roomsForAnswers({ decks, by, waiting }: Omit<Day, 'settings'>, ahead = false): Record<number, number> {
  const rooms: Record<number, number> = {};
  for (const { id } of decks) {
    const room = roomForAnswers(by.settingsOf(id), waiting.of(id), ahead);
    if (room !== null) rooms[id] = room;
  }
  return rooms;
}

/** The reviews that each deck brings today, out of the ones `waiting` in it. While they catch up, the day has one amount
 * for all of them. */
export function reviewsToday(
  { settings, by, waiting }: Pick<Day, 'settings' | 'by' | 'waiting'>,
  ahead = false,
): { all: number; of: (deckId: number | null) => number } {
  const wait = (deckId: number | null) => waiting.of(deckId).reviews + (ahead ? waiting.of(deckId).early : 0);
  if (settings.options.catchUp) {
    let room = roomForReviews(settings, waiting.all, ahead);
    const parts = new Map(
      waiting.decks.map((deckId) => {
        const part = Math.min(room, wait(deckId));
        room -= part;
        return [deckId, part] as const;
      }),
    );
    return { all: [...parts.values()].reduce((sum, one) => sum + one, 0), of: (deckId) => parts.get(deckId) ?? 0 };
  }
  const of = (deckId: number | null) =>
    Math.min(wait(deckId), roomForReviews(by.settingsOf(deckId), waiting.of(deckId), ahead));
  return { all: waiting.decks.reduce<number>((sum, deckId) => sum + of(deckId), 0), of };
}

/** Whether a deck brings no new words today: they catch up after a break, or too many of its reviews wait. All of them
 * count, also the ones over the most of a day: that is what makes new words too many. */
export const isStopped = (
  { options: { catchUp, pauseNewAbove } }: StudySettings,
  { learning, reviews }: Pick<Waiting, 'learning' | 'reviews'>,
): boolean => catchUp !== null || (pauseNewAbove > 0 && learning + reviews > pauseNewAbove);

/** New words that today can still have: the ones that each deck brings by itself, and the ones that the reader asked for
 * besides, which come from any of them that is not stopped. */
export interface Allowed {
  of: (deckId: number | null) => number;
  extra: number;
}

export function newToday({ settings, by, waiting }: Pick<Day, 'settings' | 'by' | 'waiting'>): Allowed {
  const today = todayOf(settings);
  const of = (deckId: number | null) => {
    const [own, part] = [by.settingsOf(deckId), waiting.of(deckId)];
    return isStopped(own, part) ? 0 : newLeftOf(own, today, part.newDone, part.saved);
  };
  /** Begun or still to come today beyond the amount of their decks: on a day without new words, the saved ones too. */
  const over = waiting.decks.reduce<number>(
    (sum, deckId) =>
      sum + Math.max(0, waiting.of(deckId).newDone + of(deckId) - dailyNew(by.settingsOf(deckId), today)),
    0,
  );
  return { of, extra: extraLeftOf(settings, today, over) };
}

/** Whether a deck that brings no new words because of its reviews will bring them today, once those are done. Without a
 * deck, whether all of them together will. */
export function opensToday(day: Day, deckId?: number | null): boolean {
  const { settings, by, waiting } = day;
  const [own, part] = deckId === undefined ? [settings, waiting.all] : [by.settingsOf(deckId), waiting.of(deckId)];
  if (own.options.catchUp || !isStopped(own, part)) return false;
  const today = reviewsToday(day);
  const reviews = deckId === undefined ? today.all : today.of(deckId);
  return part.reviews - reviews <= own.options.pauseNewAbove;
}

/** What waits for the reader now, in all their decks or in one. `newLeft` is given: how many words there are is not known
 * here. */
export function countsOf(day: Day, newLeft: number, only: number | null = null): StudyCounts {
  const { settings, waiting } = day;
  const { learning, later, reviews: waits, newDone } = only === null ? waiting.all : waiting.of(only);
  const today = reviewsToday(day);
  const reviews = only === null ? today.all : today.of(only);
  return {
    due: learning + reviews,
    learning,
    later,
    canWait: waits - reviews,
    newLeft,
    newDone,
    // They are of no deck: the words to hear are chosen among all of them.
    earLeft:
      only === null && !isStopped(settings, waiting.all)
        ? byEarLeft(settings, waiting.all.earDone, waiting.all.earSaved)
        : 0,
  };
}
