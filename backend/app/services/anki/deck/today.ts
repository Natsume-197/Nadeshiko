import type { AnkiDeckCounts, AnkiDeckRules } from '@brigadasos/nadeshiko-shared/ankiDeck';
import { studyDayIso, studyDayOf, studyDayStart } from '@brigadasos/nadeshiko-shared/studyDay';
import type { Db } from '@app/services/study/db';
import { loadStudySettings } from '@app/services/study/settings';
import { answersSince, cardsNow, type DeckCard } from './cards';
import { type Deck, deckClock, deckRules } from './deck';
import { type DeckDay, deckQueue } from './queue';

/** A deck with nothing to do. */
export const NO_COUNTS: AnkiDeckCounts = { due: 0, learning: 0, fresh: 0, later: 0, done: 0 };

export const sumOf = (counts: readonly AnkiDeckCounts[]): AnkiDeckCounts =>
  counts.reduce(
    (sum, one) => ({
      due: sum.due + one.due,
      learning: sum.learning + one.learning,
      fresh: sum.fresh + one.fresh,
      later: sum.later + one.later,
      done: sum.done + one.done,
    }),
    NO_COUNTS,
  );

export interface DeckToday {
  /** Numbers of cards, in the order they come. */
  order: number[];
  cards: Map<number, DeckCard>;
  rules: AnkiDeckRules[];
  counts: AnkiDeckCounts;
  /** Of the ones answered here today, those that do not come back until another day. */
  finished: number;
  nextDueAt: number | null;
  until: string | null;
  /** When the study day ends. */
  ends: number;
}

/** What is left to do today of a deck, or null when nothing of it can be done here. The day is the one `now` is in. */
export async function deckToday(db: Db, userId: number, deck: Deck, now = Date.now()): Promise<DeckToday | null> {
  if (deck.status !== 'ready' || !deck.setup) return null;
  const [{ timeZone }, answers, [row]] = await Promise.all([
    loadStudySettings(db, userId),
    answersSince(db, deck.id),
    db.query(`SELECT days FROM "AnkiDeck" WHERE id = $1`, [deck.id]) as Promise<Array<{ days: DeckDay[] | null }>>,
  ]);
  const days = row?.days ?? [];
  const clock = deckClock(deck, timeZone);
  const today = studyDayOf(now, clock.timeZone, clock.dayStartHour);
  const [start, end] = [today, today + 1].map((day) => studyDayStart(day, clock.timeZone, clock.dayStartHour)) as [
    number,
    number,
  ];
  const past = days.findIndex(({ ends }) => ends > now);
  const listed = days.slice(0, past + 1).flatMap((day) => day.cards);
  const rules = deckRules(deck, timeZone);
  const [cards, done] = await Promise.all([
    cardsNow(db, deck.id, rules, [...listed, ...answers.keys()], answers),
    db.query(
      `SELECT card_id::float8 AS card, bool_and(forgotten_at IS NOT NULL) AS forgotten FROM "AnkiReview"
        WHERE user_id = $1 AND deck_id = $2 AND reviewed_at >= $3 AND undone_at IS NULL GROUP BY card_id`,
      [userId, deck.id, new Date(start)],
    ) as Promise<Array<{ card: number; forgotten: boolean }>>,
  ]);
  const { order, counts, nextDueAt } = deckQueue(days, cards, now, { start, end }, deck.setup.limits);
  const comesBack = (id: number) => {
    const { state, dueAt } = cards.get(id)?.schedule ?? {};
    return (state === 'learning' || state === 'relearning') && (dueAt ?? 0) < end;
  };
  const last = past < 0 ? undefined : days.at(-1);
  return {
    order,
    cards,
    rules,
    counts: { ...counts, done: done.length },
    finished: done.filter(({ card, forgotten }) => !forgotten && !comesBack(card)).length,
    nextDueAt,
    until: last ? studyDayIso(studyDayOf(last.ends - 1, clock.timeZone, clock.dayStartHour)) : null,
    ends: end,
  };
}
