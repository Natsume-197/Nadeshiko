import type { AnkiDeckDone } from '@brigadasos/nadeshiko-shared/ankiDeck';
import {
  replayReview,
  RATING_FAILED,
  type StudyRating,
  type StudySchedule,
  vocabularyStateOf,
} from '@brigadasos/nadeshiko-shared/study';
import { ANSWER_KINDS, type AnswerKind, type ByButton } from '@brigadasos/nadeshiko-shared/studyApi';
import { offsetAt, studyDayOf } from '@brigadasos/nadeshiko-shared/studyDay';
import type { Db } from '@app/services/study/db';
import type { StudySettings } from '@app/services/study/settings';
import { KEPT_HERE } from '@app/services/study/theirAnki';
import { answersSince, notYetThere, type StoredSchedule } from './cards';
import { type Deck, deckRules, loadDecks } from './deck';

/**
 * What the reader has done with their decks, for their figures here: what Anki told of each day, and what they answered here
 * that Anki did not have then.
 */

export interface DeckDone {
  day: number;
  answers: number;
  /** Different ones within the day. */
  words: number;
  minutes: number;
  /** Words that came back before they were known, and how many of them were remembered. */
  young: number;
  young_remembered: number;
  known: number;
  known_remembered: number;
  /** How many words more are known since. */
  learned: number;
  /** The answers to the cards of each kind, by their button, and what they took. */
  kinds: Record<AnswerKind, { buttons: ByButton; minutes: number }>;
  /** Of each hour of the clock, how many answers and how many of them right. */
  hours: Array<[answers: number, right: number]>;
}

type Sums = Omit<DeckDone, 'day' | 'answers' | 'minutes' | 'kinds' | 'hours'>;

const emptyDay = (day: number): DeckDone => ({
  day,
  answers: 0,
  words: 0,
  minutes: 0,
  young: 0,
  young_remembered: 0,
  known: 0,
  known_remembered: 0,
  learned: 0,
  kinds: Object.fromEntries(
    ANSWER_KINDS.map((kind) => [kind, { buttons: [0, 0, 0, 0], minutes: 0 }]),
  ) as unknown as DeckDone['kinds'],
  hours: Array.from({ length: 24 }, () => [0, 0]),
});

/** The days with something done, by their number. */
class Days {
  readonly all = new Map<number, DeckDone>();

  constructor(private readonly clock: Pick<StudySettings, 'timeZone' | 'dayStartHour'>) {}

  dayOf(at: number): number {
    return studyDayOf(at, this.clock.timeZone, this.clock.dayStartHour);
  }

  add(day: number, sums: Partial<Sums>): void {
    const done = this.on(day);
    for (const [name, count] of Object.entries(sums) as Array<[keyof Sums, number]>) done[name] += count;
  }

  /** So many answers to a kind of card, of one button. */
  addAnswers(day: number, kind: AnswerKind, rating: number, answers: number): void {
    const done = this.on(day);
    const button = Math.min(4, Math.max(1, rating)) - 1;
    done.answers += answers;
    done.kinds[kind].buttons[button] = (done.kinds[kind].buttons[button] ?? 0) + answers;
  }

  addMinutes(day: number, kind: AnswerKind, minutes: number): void {
    const done = this.on(day);
    done.minutes += minutes;
    done.kinds[kind].minutes += minutes;
  }

  addHour(day: number, hour: number, answers: number, right: number): void {
    const sum = this.on(day).hours[hour];
    if (!sum) return;
    sum[0] += answers;
    sum[1] += right;
  }

  /** One that was given here. */
  addOne(kind: AnswerKind, { at, rating, ms }: { at: number; rating: number; ms: number }): void {
    const day = this.dayOf(at);
    this.addAnswers(day, kind, rating, 1);
    this.addMinutes(day, kind, ms / 60_000);
    const hour = new Date(at + offsetAt(at, this.clock.timeZone)).getUTCHours();
    this.addHour(day, hour, 1, Number(rating !== RATING_FAILED));
  }

  private on(day: number): DeckDone {
    const done = this.all.get(day) ?? emptyDay(day);
    this.all.set(day, done);
    return done;
  }
}

const isKnown = (card: StudySchedule) => vocabularyStateOf(card) === 'known';

/** What an answer to this card is. */
function kindOf(card: StudySchedule): AnswerKind {
  if (card.state === 'review') return isKnown(card) ? 'mature' : 'young';
  return card.state === 'relearning' ? 'relearning' : 'learning';
}

/** The days with something done, in any order, with all of their decks or with `only` one. */
export async function deckDone(
  db: Db,
  userId: number,
  settings: Pick<StudySettings, 'timeZone' | 'dayStartHour'>,
  only?: number,
): Promise<DeckDone[]> {
  const days = new Days(settings);
  const decks = only === 0 ? [] : await loadDecks(db, userId, only);
  for (const deck of decks) {
    const [row]: Array<{ history: AnkiDeckDone[] | null }> = await db.query(
      `SELECT history FROM "AnkiDeck" WHERE id = $1`,
      [deck.id],
    );
    const cleared = (await clearedAt(db, [deck.id])).get(deck.id);
    // Of the day when they cleared it Anki only tells the whole.
    const last = cleared === undefined ? Number.NEGATIVE_INFINITY : days.dayOf(cleared);
    for (const done of row?.history ?? []) if (done[0] > last) addDone(days, done);
    await addAnswersSince(db, deck, settings.timeZone, days, cleared);
  }
  if (only === undefined) {
    const seen = new Set<string>();
    for (const { at, card_id, rating, duration_ms } of await answersToRemoved(db, userId, decks)) {
      const answered = `${days.dayOf(at.getTime())}:${card_id}`;
      if (!seen.has(answered)) days.add(days.dayOf(at.getTime()), { words: 1 });
      seen.add(answered);
      // What the card was then is not known any more.
      days.addOne('learning', { at: at.getTime(), rating, ms: duration_ms });
    }
  }
  return [...days.all.values()].filter(({ answers, learned }) => answers > 0 || learned !== 0);
}

/** What Anki told of a day. */
function addDone(days: Days, done: AnkiDeckDone): void {
  const [day, , words, , , young, remembered, known, knownRemembered, learned, buttons, times, hours] = done;
  days.add(day, { words, young, young_remembered: remembered, known, known_remembered: knownRemembered, learned });
  for (const [i, kind] of ANSWER_KINDS.entries()) {
    for (let button = 0; button < 4; button++) {
      days.addAnswers(day, kind, button + 1, buttons[4 * i + button] ?? 0);
    }
    days.addMinutes(day, kind, (times[i] ?? 0) / 60_000);
  }
  for (const [hour, answers, right] of hours) days.addHour(day, hour, answers, right);
}

/** What was answered here to the decks that the reader has removed. The answers that are on a card of theirs count there. */
const answersToRemoved = (
  db: Db,
  userId: number,
  decks: readonly Deck[],
): Promise<Array<{ at: Date; card_id: string; rating: StudyRating; duration_ms: number }>> =>
  db.query(
    `SELECT reviewed_at AS at, card_id, rating, duration_ms FROM "AnkiReview" a
      WHERE user_id = $1 AND deck_id <> ALL($2::int[]) AND undone_at IS NULL AND forgotten_at IS NULL AND refused IS NULL
        AND NOT ${KEPT_HERE}
        AND NOT EXISTS (SELECT 1 FROM "StudyReview" s
                         WHERE s.user_id = $1 AND s.origin <> 0 AND s.undone_at IS NULL
                           AND s.reviewed_at BETWEEN a.reviewed_at - interval '1 second'
                                                 AND a.reviewed_at + interval '1 second')`,
    [userId, decks.map(({ id }) => id)],
  );

/** When the reader last cleared their history, of the decks that had something of it. */
export async function clearedAt(db: Db, decks: readonly number[]): Promise<Map<number, number>> {
  const rows: Array<{ id: number; at: Date }> = await db.query(
    `SELECT id, (SELECT max(one) FROM unnest(forgotten_at) one) AS at FROM "AnkiDeck"
      WHERE id = ANY($1::int[]) AND forgotten_at <> '{}'`,
    [decks],
  );
  return new Map(rows.map(({ id, at }) => [id, at.getTime()]));
}

async function addAnswersSince(
  db: Db,
  deck: Deck,
  timeZone: string,
  days: Days,
  cleared = Number.NEGATIVE_INFINITY,
): Promise<void> {
  const answers = await answersSince(db, deck.id);
  if (answers.size === 0) return;
  const rules = deckRules(deck, timeZone);
  const rows: Array<{ card_id: string; schedule: StoredSchedule }> = await db.query(
    `SELECT card_id, schedule FROM "AnkiCard" WHERE deck_id = $1 AND card_id = ANY($2::bigint[]) AND schedule IS NOT NULL`,
    [deck.id, [...answers.keys()]],
  );
  const sent = new Map(rows.map((row) => [Number(row.card_id), row.schedule]));
  for (const [card, reviews] of answers) {
    const { rules: which = -1, ...schedule } = sent.get(card) ?? {};
    const own = rules[which];
    // Of one that is no longer in the lists, only that it was answered is known.
    let now = own ? (schedule as StudySchedule) : null;
    let last = now?.lastReviewAt ?? null;
    for (const review of notYetThere(reviews, last)) {
      const { reviewedAt: at, rating, durationMs: ms } = review;
      const day = days.dayOf(at);
      const isFirst = last === null || days.dayOf(last) !== day;
      last = at;
      const isCounted = at > cleared;
      if (isCounted) {
        days.addOne(now ? kindOf(now) : 'learning', { at, rating, ms });
        days.add(day, { words: Number(isFirst) });
      }
      if (!now || !own) continue;
      const before = now;
      now = replayReview(before, review, { rules: own, seed: String(card) });
      if (!isCounted) continue;
      // A second answer of the day says nothing of the memory.
      if (isFirst && before.state === 'review') {
        const remembered = Number(rating !== RATING_FAILED);
        days.add(
          day,
          isKnown(before) ? { known: 1, known_remembered: remembered } : { young: 1, young_remembered: remembered },
        );
      }
      days.add(day, { learned: Number(isKnown(now)) - Number(isKnown(before)) });
    }
  }
}
