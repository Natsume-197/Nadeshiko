import { describe, expect, it } from 'vitest';
import { newSchedule, type StudySchedule } from '@brigadasos/nadeshiko-shared/study';
import { type DeckDay, deckQueue, type QueueCard } from '@app/services/anki/deck/queue';
import type { DayLimits } from '@app/services/anki/deck/raw';

const DAY = 86_400_000;
const MINUTE = 60_000;
/** The first study day of the lists begins here. */
const START = Date.UTC(2026, 11, 23, 4);
const NOON = START + 8 * 3_600_000;

const review = (dueAt = START): StudySchedule => ({ ...newSchedule(dueAt), state: 'review', intervalDays: 5, reps: 3 });
const step = (dueAt: number): StudySchedule => ({ ...newSchedule(dueAt), state: 'learning', reps: 1 });

/** `12n` is a new card, `12` a review. The tens are the note, so 12 and 13 are sisters. */
type Listed = number | `${number}n`;
const idOf = (card: Listed) => Number.parseInt(String(card), 10);

function deck(lists: Listed[][], answered: Record<number, Partial<QueueCard>> = {}, own: Partial<DayLimits> = {}) {
  const limits = { fresh: 20, reviews: 200, newApart: false, buries: false, ...own };
  const days: DeckDay[] = lists.map((cards, turn) => ({
    ends: START + (turn + 1) * DAY,
    cards: cards.map(idOf),
    fresh: cards.filter((card) => typeof card === 'string').length,
  }));
  /** Only the cards of the lists up to today are looked at, and the ones answered here. */
  const at = (now: number) => {
    const turn = Math.floor((now - START) / DAY);
    const cards = new Map<number, QueueCard>();
    for (const card of lists.slice(0, turn + 1).flat()) {
      const id = idOf(card);
      const fresh = typeof card === 'string';
      cards.set(id, { id, note: Math.floor(id / 10), fresh, schedule: fresh ? newSchedule() : review(), answers: [] });
    }
    for (const [id, change] of Object.entries(answered)) {
      const card = cards.get(Number(id)) ?? { id: Number(id), note: Math.floor(Number(id) / 10), fresh: false };
      cards.set(Number(id), { schedule: review(), answers: [], ...card, ...change });
    }
    return deckQueue(days, cards, now, { start: START + turn * DAY, end: START + (turn + 1) * DAY }, limits);
  };
  return at;
}

describe('the cards of today', () => {
  it('come as Anki ordered them', () => {
    const { order, counts, nextDueAt } = deck([[10, '20n', 30, '40n', 50], [60]])(NOON);
    expect(order).toEqual([10, 20, 30, 40, 50]);
    expect(counts).toEqual({ due: 3, learning: 0, fresh: 2, later: 0 });
    expect(nextDueAt).toBeNull();
  });

  it('are the ones not answered here yet', () => {
    const done = { schedule: review(START + 9 * DAY), answers: [NOON - MINUTE] };
    expect(deck([[10, '20n', 30]], { 10: done })(NOON).order).toEqual([20, 30]);
  });

  it('are none once the days that came are over, but for the steps that were begun', () => {
    const late = START + 2 * DAY + MINUTE;
    const at = deck([[10, 20], [30]], { 10: { schedule: step(late - MINUTE), answers: [late - 2 * MINUTE] } });
    expect(at(late)).toEqual({ order: [10], counts: { due: 1, learning: 1, fresh: 0, later: 0 }, nextDueAt: null });
  });
});

describe('days that were skipped', () => {
  it('leave their reviews first, before the ones of today', () => {
    expect(deck([[10, 20], [30], [40, 20]])(NOON + 2 * DAY).order).toEqual([10, 20, 30, 40]);
  });

  it('do not pile up new cards: the older ones take the places of today', () => {
    const at = deck([
      ['10n', '20n', 30],
      ['40n', 50, '60n'],
      [70, '80n', 90, '100n'],
    ]);
    const { order, counts } = at(NOON + 2 * DAY);
    expect(order).toEqual([30, 50, 70, 10, 90, 20]);
    expect(counts).toEqual({ due: 4, learning: 0, fresh: 2, later: 0 });
  });

  it('count the new cards begun here today, not the ones of other days', () => {
    const lists: Listed[][] = [
      ['10n', '20n'],
      ['30n', '40n'],
    ];
    const begun = (at: number) => ({ fresh: true, schedule: review(START + 5 * DAY), answers: [at] });
    expect(deck(lists, { 10: begun(NOON) })(NOON + DAY).order).toEqual([20, 30]);
    expect(deck(lists, { 10: begun(NOON + DAY - MINUTE) })(NOON + DAY).order).toEqual([20]);
  });

  it('do not bring more than the deck allows in a day, the oldest first', () => {
    const lists: Listed[][] = [[10, 20], [30, 40, '50n'], [60]];
    const limit = { reviews: 3 };
    const { order, counts } = deck(lists, {}, limit)(NOON + 2 * DAY);
    expect(order).toEqual([10, 20, 30]);
    expect(counts).toEqual({ due: 3, learning: 0, fresh: 0, later: 0 });

    // What was done here today is of today, and tomorrow brings the rest.
    const today = { 10: { schedule: review(START + 9 * DAY), answers: [NOON + 2 * DAY - MINUTE] } };
    expect(deck(lists, today, limit)(NOON + 2 * DAY).order).toEqual([20, 30]);
    const yesterday = { 10: { schedule: review(START + 9 * DAY), answers: [NOON + DAY] } };
    expect(deck(lists, yesterday, limit)(NOON + 2 * DAY).order).toEqual([20, 30, 40]);
  });

  it('bring new cards in the room that the reviews leave, or all of a day if they go apart', () => {
    const lists: Listed[][] = [[10, 20], ['30n', '40n'], [50]];
    expect(deck(lists, {}, { reviews: 4 })(NOON + 2 * DAY).order).toEqual([10, 20, 50, 30]);
    expect(deck(lists, {}, { reviews: 4, newApart: true })(NOON + 2 * DAY).order).toEqual([10, 20, 50, 30, 40]);
    expect(deck(lists, {}, { reviews: 2, newApart: true })(NOON + 2 * DAY).order).toEqual([10, 20, 30, 40]);
  });

  it('do not count what was in its steps in Anki', () => {
    const left = { 10: { schedule: step(START - MINUTE) } };
    expect(
      deck(
        [
          [10, 20],
          [30, 40],
        ],
        left,
        { reviews: 2 },
      )(NOON + DAY).order,
    ).toEqual([10, 20, 30]);
  });

  it('show all that today allows even if its own list has fewer new cards', () => {
    expect(
      deck([
        ['10n', '20n', '30n'],
        [40, '50n'],
      ])(NOON + DAY).order,
    ).toEqual([40, 10, 20, 30]);
  });
});

it('today has room for all of its own list, whatever the deck allows', () => {
  const list: Listed[] = [10, 20, '30n', 40];
  const limit = { reviews: 1 };
  expect(deck([list], {}, limit)(NOON).order).toEqual([10, 20, 30, 40]);
  const done = { schedule: review(START + 9 * DAY), answers: [NOON - MINUTE] };
  expect(deck([list], { 10: done, 30: { ...done, fresh: true } }, limit)(NOON).order).toEqual([20, 40]);
});

describe('two cards of a note', () => {
  const buries = { buries: true };
  const lists = [
    [10, 20],
    [11, 30],
  ];

  it('are both for today when Anki put them together', () => {
    expect(deck([[10, 11, 20]], {}, buries)(NOON).order).toEqual([10, 11, 20]);
  });

  it('are not when each comes from another day, if the deck keeps them apart', () => {
    expect(deck(lists)(NOON + DAY).order).toEqual([10, 20, 11, 30]);
    expect(deck(lists, {}, buries)(NOON + DAY).order).toEqual([10, 20, 30]);
  });

  it('the other one waits a day after an answer, and then comes', () => {
    const answered = (when: number, days = 9) => ({ 10: { schedule: review(START + days * DAY), answers: [when] } });
    expect(deck(lists, answered(NOON + DAY - MINUTE), buries)(NOON + DAY).order).toEqual([20, 30]);
    expect(deck(lists, answered(NOON), buries)(NOON + DAY).order).toEqual([20, 11, 30]);
    // Unless that one is for today again.
    expect(deck(lists, answered(NOON, 1), buries)(NOON + DAY).order).toEqual([10, 20, 30]);
  });
});

describe('cards in their steps', () => {
  const began = (minutes: number) => ({ schedule: step(NOON + minutes * MINUTE), answers: [NOON - 10 * MINUTE] });

  it('come back first when their time is up, the longest waiting before', () => {
    const at = deck([[10, 20, 30]], { 10: began(-1), 20: began(-2) });
    expect(at(NOON)).toMatchObject({ order: [20, 10, 30], counts: { due: 3, learning: 2, later: 0 } });
  });

  it('come some minutes early when there is nothing else, and say when if it is more', () => {
    const at = deck([[10, 20, 30]], { 10: began(15), 20: began(40), 30: began(30) });
    expect(at(NOON)).toEqual({
      order: [10],
      counts: { due: 0, learning: 0, fresh: 0, later: 3 },
      nextDueAt: NOON + 15 * MINUTE,
    });
  });

  it('that Anki had begun wait for their time too, and one of yesterday keeps its place', () => {
    const anki = (dueAt: number) => ({ schedule: step(dueAt) });
    const at = deck([[10, 20, 30, 40]], {
      20: anki(NOON - MINUTE),
      30: anki(NOON + 50 * MINUTE),
      40: anki(START - MINUTE),
    });
    expect(at(NOON)).toMatchObject({ order: [20, 10, 40], counts: { due: 3, learning: 2, later: 1 } });
  });

  it('with a step of days are for that day', () => {
    const at = deck([[10], [20]], { 10: { schedule: step(NOON + DAY), answers: [NOON] } });
    expect(at(NOON)).toMatchObject({ order: [], counts: { due: 0, later: 0 }, nextDueAt: null });
    // From early in the morning, not from the hour of the answer.
    expect(at(START + DAY + MINUTE)).toMatchObject({ order: [10, 20], counts: { due: 2, learning: 1, later: 0 } });
  });
});

describe('a card answered here', () => {
  const answered = (more: Partial<QueueCard> = {}) => ({
    10: { schedule: review(START + 2 * DAY), answers: [NOON], ...more },
  });

  it('comes again on the day it was told, before the others', () => {
    const at = deck([[10], [20], [30]], answered());
    expect(at(NOON + DAY).order).toEqual([20]);
    expect(at(NOON + 2 * DAY).order).toEqual([10, 20, 30]);
  });

  it('is not new any more, and is one of the reviews of its day', () => {
    const { order, counts } = deck([['10n'], [20], [30, '40n']], answered({ fresh: true }), { reviews: 2 })(
      NOON + 2 * DAY,
    );
    expect(order).toEqual([10, 20]);
    expect(counts).toEqual({ due: 2, learning: 0, fresh: 0, later: 0 });
  });
});
