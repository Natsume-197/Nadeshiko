import type { AnkiDeckCounts } from '@brigadasos/nadeshiko-shared/ankiDeck';
import { countCards, LEARN_AHEAD_MS, type StudySchedule } from '@brigadasos/nadeshiko-shared/study';
import type { DayLimits } from './raw';

/** Which cards of a deck are for now, and in what order. Anki sent them by days, each day as if the reader had done the
 * ones before it; here that has to hold when they skipped some, or did them here. */

/** The cards of a study day, in Anki's order. */
export interface DeckDay {
  ends: number;
  cards: number[];
  /** How many of them are new. */
  fresh: number;
}

export interface QueueCard {
  id: number;
  note: number;
  /** New in Anki, whatever has been answered here. */
  fresh: boolean;
  /** Where the answers given here take it from what Anki sent, and when they were given. */
  schedule: StudySchedule;
  answers: number[];
}

export interface DeckQueue {
  /** Numbers of cards. The last ones may be some minutes early, for when there is nothing else. */
  order: number[];
  counts: Omit<AnkiDeckCounts, 'done'>;
  nextDueAt: number | null;
}

const byDue = (a: QueueCard, b: QueueCard) => a.schedule.dueAt - b.schedule.dueAt || a.id - b.id;
const isNew = ({ fresh, answers }: QueueCard) => fresh && answers.length === 0;

/** `cards` are the ones of the lists up to today and the ones answered here. */
export function deckQueue(
  days: readonly DeckDay[],
  cards: ReadonlyMap<number, QueueCard>,
  now: number,
  day: { start: number; end: number },
  limits: DayLimits,
): DeckQueue {
  // One that was in its steps in Anki since before today has its place in the lists.
  const timed = [...cards.values()]
    .filter(({ schedule: { state } }) => state === 'learning' || state === 'relearning')
    .filter((card) => card.answers.length > 0 || card.schedule.dueAt > day.start)
    .sort(byDue);
  // A step that ends on another day is for all of that day, whatever the hour.
  const isUp = ({ answers, schedule: { dueAt } }: QueueCard) =>
    dueAt <= now || (dueAt < day.end && (answers.at(-1) ?? now) < day.start);
  const back = timed.filter(isUp);
  const later = timed.filter((card) => !isUp(card) && card.schedule.dueAt < day.end);
  const ahead = later.filter(({ schedule }) => schedule.dueAt <= now + LEARN_AHEAD_MS);

  const today = days.findIndex(({ ends }) => ends > now);
  const rest = today < 0 ? [] : withoutSteps(days, today, cards, new Set(timed), day, limits);
  const order = [...back, ...rest];
  const fresh = rest.filter(isNew).length;
  const { learning } = countCards(order.map(({ schedule }) => schedule));
  return {
    order: [...order, ...ahead].map(({ id }) => id),
    counts: { due: order.length - fresh, learning, fresh, later: later.length },
    nextDueAt: order.length === 0 ? (later[0]?.schedule.dueAt ?? null) : null,
  };
}

/** What is left of today: the cards answered here on other days that are due again, the reviews of the days that were
 * skipped, and today's list. */
function withoutSteps(
  days: readonly DeckDay[],
  today: number,
  cards: ReadonlyMap<number, QueueCard>,
  timed: ReadonlySet<QueueCard>,
  { start, end }: { start: number; end: number },
  limits: DayLimits,
): QueueCard[] {
  const turns = new Map<number, number>();
  days.slice(0, today + 1).forEach((list, turn) => {
    for (const id of list.cards) if (!turns.has(id)) turns.set(id, turn);
  });

  const again: QueueCard[] = [];
  const done = { fresh: 0, reviews: 0 };
  const turnOfNote = new Map<number, number>();
  for (const card of cards.values()) {
    const { id, note, fresh, answers, schedule } = card;
    if ((answers.at(-1) ?? 0) >= start) done[fresh && (answers[0] ?? 0) >= start ? 'fresh' : 'reviews'] += 1;
    else if (answers.length > 0 && schedule.state === 'review' && schedule.dueAt < end) again.push(card);
    else continue;
    turnOfNote.set(note, turns.get(id) ?? -1);
  }
  const earlier: QueueCard[] = [];
  const list: QueueCard[] = [];
  for (const [id, turn] of turns) {
    const card = cards.get(id);
    if (!card || card.answers.length > 0) continue;
    const first = turnOfNote.get(card.note) ?? turn;
    turnOfNote.set(card.note, first);
    // Two cards of a note are for the same day if Anki put them in the same list.
    if (limits.buries && first !== turn) continue;
    if (!timed.has(card)) (turn < today ? earlier : list).push(card);
  }

  // As in Anki, what was skipped does not pile up, new cards take the room that the reviews leave, and steps always come.
  // Today's list has room in any case: Anki may have made it with limits only for today.
  const { cards: listed = [], fresh: listedNew = 0 } = days[today] ?? {};
  const room = limits.newApart
    ? Math.max(limits.reviews, listed.length - listedNew) - done.reviews
    : Math.max(limits.reviews, listed.length) - done.reviews - done.fresh;
  const all = [...again.sort(byDue), ...earlier, ...list];
  const reviews = all.filter(({ schedule }) => schedule.state === 'review');
  const cut = new Set(reviews.splice(Math.max(0, room)));
  const newRoom = Math.max(...days.map((day) => day.fresh)) - done.fresh;
  // The new cards of the skipped days come before today's, in the places of these.
  const fresh = all
    .filter(isNew)
    .slice(0, Math.max(0, limits.newApart ? newRoom : Math.min(newRoom, room - reviews.length)));

  // First what was learned or failed here: whoever stops halfway every day would never see it again.
  const order = [...again, ...earlier].filter((card) => !isNew(card) && !cut.has(card));
  let taken = 0;
  for (const card of list) {
    const next = card.fresh ? fresh[taken++] : !cut.has(card) && card;
    if (next) order.push(next);
  }
  return [...order, ...fresh.slice(taken)];
}
