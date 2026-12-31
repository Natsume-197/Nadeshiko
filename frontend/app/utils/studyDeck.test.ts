import { describe, expect, test } from 'vitest';
import { usualWeights } from '@brigadasos/nadeshiko-shared/fsrs';
import { DAY, exportedCard, NOON, reviewSchedule, RULES, schedule } from '../../test/study-fixtures';
import type { ExportedReview } from './study';
import { ankiCard, ankiReviews, ankiWeights, firstStudyDay, noteGuid } from './studyDeck';

/** 10 March 2026, as a number of days. */
const TODAY = 20_522;
const MINUTE = 60_000;

const review = (at: number, rating: number, interval: number, state: number): ExportedReview => ({
  id: `r-${at}`,
  at,
  rating,
  interval,
  ms: 4000,
  state,
  segment: null,
  origin: 'web',
});

describe('ankiCard', () => {
  test('a new card keeps its turn', () => {
    expect(ankiCard(exportedCard(), RULES, TODAY, 7)).toEqual({
      type: 0,
      suspended: false,
      due: 7,
      intervalDays: 0,
      reps: 0,
      lapses: 0,
      stepsLeft: 0,
      memory: null,
    });
  });

  test('a review card is due on its study day, counted from the first one', () => {
    const card = exportedCard({
      suspended: true,
      schedule: reviewSchedule({ stability: 12.345678, difficulty: 6.54321, dueAt: NOON + 2 * DAY, lapses: 1 }),
    });
    expect(ankiCard(card, RULES, TODAY - 3, 0)).toEqual({
      type: 2,
      suspended: true,
      due: 5,
      intervalDays: 5,
      reps: 3,
      lapses: 1,
      stepsLeft: 0,
      memory: { s: 12.3457, d: 6.543, dr: 0.9, decay: 0.154, lrt: (NOON - 5 * DAY) / 1000 },
    });
  });

  test('from FSRS-7 it goes with the usual FSRS-6 of Anki, and keeps the days until it is forgotten', () => {
    const [six, seven] = [usualWeights(6), usualWeights(7)];
    expect(ankiWeights({ weights: seven })).toEqual(six);
    const own = six.map((weight, i) => (i === 20 ? 0.3 : weight));
    expect(ankiWeights({ weights: own })).toBe(own);
    const card = exportedCard({
      schedule: reviewSchedule({ stability: 12, difficulty: 6, traces: { slow: 20, fast: 3 } }),
    });
    expect(ankiCard(card, { ...RULES, weights: seven }, TODAY, 0).memory).toMatchObject({ s: 12, d: 6, decay: 0.154 });
  });

  test('after midnight, and before the reader’s day starts, it is still the day before', () => {
    const oneInTheMorning = Date.parse('2026-03-11T06:00:00Z');
    const card = exportedCard({ schedule: reviewSchedule({ dueAt: oneInTheMorning }) });
    expect(ankiCard(card, RULES, TODAY, 0).due).toBe(0);
  });

  test('a card being learned is due at a moment, with the steps it has left', () => {
    const rules = { ...RULES, learningSteps: [1, 10, 30], relearningSteps: [10] };
    const learning = schedule({ state: 'learning', step: 1, dueAt: NOON + 10 * MINUTE, stability: 1, difficulty: 5 });
    expect(ankiCard(exportedCard({ schedule: learning }), rules, TODAY, 0)).toMatchObject({
      type: 1,
      due: NOON / 1000 + 600,
      intervalDays: 0,
      stepsLeft: 2,
    });
    const again = schedule({ state: 'relearning', step: 0, dueAt: NOON, intervalDays: 0, stability: 1, difficulty: 5 });
    expect(ankiCard(exportedCard({ schedule: again }), rules, TODAY, 0)).toMatchObject({
      type: 3,
      intervalDays: 1,
      stepsLeft: 1,
    });
  });
});

describe('ankiReviews', () => {
  test('each answer keeps its time, what it gave and what came before', () => {
    const reviews = [
      review(NOON - 6 * DAY, 1, -600, 0),
      review(NOON - 6 * DAY + 10 * MINUTE, 3, 2, 1),
      review(NOON - 4 * DAY, 1, -600, 2),
      review(NOON - 4 * DAY + 10 * MINUTE, 3, 1, 3),
    ];
    const rows = ankiReviews(exportedCard({ reviews }), { ...RULES, weights: usualWeights(6) });
    expect(rows.map(({ ease, interval, lastInterval, kind, ms }) => [ease, interval, lastInterval, kind, ms])).toEqual([
      [1, -600, 0, 0, 4000],
      [3, 2, -600, 0, 4000],
      [1, -600, 2, 1, 4000],
      [3, 1, -600, 2, 4000],
    ]);
    // Difficulty grows with a failure, and Anki writes it from 100 (easiest) to 1100.
    expect(rows.map((row) => row.factor)).toEqual([701, 700, 967, 965]);
  });

  test('starting over forgets what came before; a card that came learned says how many days it had', () => {
    const over = exportedCard({ reviews: [review(NOON - 9 * DAY, 3, 2, 0), review(NOON - 2 * DAY, 0, 0, 2)] });
    expect(ankiReviews(over, RULES)[1]).toEqual({
      at: NOON - 2 * DAY,
      ease: 0,
      interval: 0,
      lastInterval: 2,
      factor: 0,
      ms: 0,
      kind: 4,
    });
    const learned = exportedCard({ reviews: [review(NOON - 9 * DAY, 0, 30, 0)] });
    expect(ankiReviews(learned, RULES)[0]).toMatchObject({ ease: 0, interval: 30, factor: 2500, kind: 4 });
  });
});

test('the deck starts on its earliest due day, so no card is due before it', () => {
  const overdue = exportedCard({ schedule: reviewSchedule({ dueAt: NOON - 4 * DAY }) });
  const learning = exportedCard({ schedule: schedule({ state: 'learning', dueAt: NOON - 9 * DAY }) });
  expect(firstStudyDay([learning, overdue], RULES, NOON)).toBe(TODAY - 4);
  expect(firstStudyDay([], RULES, NOON)).toBe(TODAY);
});

test('noteGuid leaves out the usual kind of card and says the others', () => {
  expect(noteGuid('1358280:たべる:reading')).toBe('nadeshiko:1358280:たべる');
  expect(noteGuid('1358280:たべる:writing')).toBe('nadeshiko:1358280:たべる:writing');
});
