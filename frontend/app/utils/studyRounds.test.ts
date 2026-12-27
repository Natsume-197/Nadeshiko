import { describe, expect, test } from 'vitest';
import { formatHour, opensAt, roundsIn, type StudyRounds, viewRounds } from './studyRounds';

const MINUTE = 60_000;
const T = 1_800_000_000_000;
/** Five hours, a round every hour. */
const PLAN: StudyRounds = { from: T, until: T + 300 * MINUTE, every: 60, cards: null, late: 'spread', extra: null };
/** So many cards, one a second, from a minute after the rounds began. */
const done = (count: number, minute = 0) => Array.from({ length: count }, (_, i) => T + minute * MINUTE + i * 1000);
const view = (minute: number, times: number[], total: number, plan: Partial<StudyRounds> = {}) =>
  viewRounds({ rounds: { ...PLAN, ...plan }, times, left: total - times.length }, T + minute * MINUTE);

describe('the rounds of a day', () => {
  test('share the cards, and what is asked of a round does not change while it is done', () => {
    expect(view(0, [], 700)).toMatchObject({ status: 'open', index: 0, done: 0, cards: 140, all: 700, ahead: 0 });
    expect(view(20, done(139), 700)).toMatchObject({ status: 'open', done: 139, cards: 140 });
    expect(view(20, done(140), 700)).toMatchObject({ status: 'done', hasNext: true, ends: T + 60 * MINUTE, ahead: 0 });
    expect(view(20, done(150), 700).ahead).toBe(10);
    // Going on makes the next ones shorter.
    expect(view(61, done(300), 700)).toMatchObject({ status: 'open', index: 1, done: 0, cards: 100 });
  });

  test('take on what was left undone, all of them or the next one', () => {
    const times = done(60);
    expect(view(65, times, 700)).toMatchObject({ index: 1, cards: 160, ahead: -80 });
    expect(view(65, times, 700, { late: 'carry' })).toMatchObject({ index: 1, cards: 220, ahead: -80 });
    expect(view(65, times, 700).rounds).toEqual([
      { done: 60, cards: 140, isFull: false },
      { done: 0, cards: 160, isFull: false },
      ...Array.from({ length: 3 }, () => ({ done: 0, cards: null, isFull: false })),
    ]);
  });

  test('add up to all the cards, whatever their number', () => {
    for (const late of ['spread', 'carry'] as const) {
      for (const total of [1, 3, 7, 23, 141]) {
        const times: number[] = [];
        for (let round = 0; round < 5; round += 1) {
          const { cards } = view(round * 60, times, total, { late });
          times.push(...done(cards, round * 60 + 1));
        }
        expect(times).toHaveLength(total);
        expect(view(299, times, total, { late }).status).toBe('finished');
      }
    }
  });

  test('can be for some of the cards only, or for fewer than there were', () => {
    expect(view(0, [], 900, { cards: 700 })).toMatchObject({ all: 700, cards: 140 });
    expect(view(10, done(700), 900, { cards: 700 }).status).toBe('finished');
    expect(view(0, [], 50, { cards: 700 })).toMatchObject({ all: 50, cards: 10 });
    expect(view(0, [], 0).status).toBe('finished');
  });

  test('over with cards left, take one more round for all of them', () => {
    expect(view(301, done(400), 700)).toMatchObject({ status: 'over', allDone: 400, all: 700, hasNext: false });
    const extra = { from: T + 310 * MINUTE, until: T + 370 * MINUTE };
    const more = view(320, [...done(400), ...done(20, 311)], 700, { extra });
    expect(more).toMatchObject({
      status: 'open',
      isExtra: true,
      index: 5,
      done: 20,
      cards: 300,
      ends: extra.until,
      ahead: 0,
    });
    expect(more.rounds).toHaveLength(6);
    expect(view(371, done(400), 700, { extra }).status).toBe('over');
  });

  test('of a time that is not even have a shorter one at the end', () => {
    expect([roundsIn(300, 60), roundsIn(90, 60), roundsIn(15, 60)]).toEqual([5, 2, 1]);
    const plan = { ...PLAN, until: T + 90 * MINUTE };
    expect(view(70, [], 10, plan)).toMatchObject({ index: 1, ends: plan.until, hasNext: false });
    expect(opensAt(plan, T)).toEqual([T + 60 * MINUTE]);
    expect(opensAt(PLAN, T + 130 * MINUTE)).toEqual([180, 240].map((minute) => T + minute * MINUTE));
  });

  test('say their hour as the reader writes it', () => {
    expect(formatHour(Date.UTC(2026, 0, 1, 16, 5), 'es')).toMatch(/^\d{1,2}:05$/);
  });
});
