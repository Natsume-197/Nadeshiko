import { describe, expect, it } from 'vitest';
import {
  DEFAULT_RULES as rules,
  newSchedule,
  replayReview,
  type StudySchedule,
} from '@brigadasos/nadeshiko-shared/study';
import type { ExportedReview } from '@brigadasos/nadeshiko-shared/studyApi';
import { memoryOfCard } from '@app/services/study/memory';

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 26, 12);

const answer = (daysAgo: number, rating: number, interval = 0): ExportedReview => ({
  id: String(daysAgo),
  at: NOW - daysAgo * DAY,
  rating,
  interval,
  ms: 0,
  state: 2,
  segment: null,
  origin: 'web',
});

/** How the card is after those answers. */
const leftBy = (reviews: readonly ExportedReview[]): StudySchedule =>
  reviews.reduce(
    (card, { at, rating, interval }) =>
      replayReview(card, { rating: rating as 1 | 3, reviewedAt: at, interval }, { rules, seed: 'x' }),
    newSchedule(),
  );
const memoryOf = (reviews: readonly ExportedReview[], card = leftBy(reviews)) =>
  memoryOfCard(reviews, card, rules, 'x', NOW);

describe('how the memory of a card has gone', () => {
  const answers = [answer(60, 4), answer(45, 3), answer(20, 1), answer(20 - 0.01, 3), answer(9, 3)];

  it('falls between answers, is whole again with each one, and goes on until it comes back', () => {
    const memory = memoryOf(answers);
    const curve = memory?.curve ?? [];

    expect(memory).toMatchObject({ goal: rules.retention, now: NOW });
    expect(curve[0]).toEqual([NOW - 60 * DAY, 1]);
    expect(curve.at(-1)?.[0]).toBeGreaterThan(NOW + 3 * DAY);
    const whole = curve.filter(([, recall]) => recall === 1).map(([at]) => Math.round((NOW - at) / DAY));
    // The one it failed and the one that followed are the same moment here.
    expect(whole).toEqual([60, 45, 20, 9]);
    for (const [i, [at, recall]] of curve.entries()) {
      const [before, was] = curve[i - 1] ?? [at, 1];
      expect(at).toBeGreaterThanOrEqual(before);
      if (recall < 1) expect(recall).toBeLessThanOrEqual(was);
    }
    expect(curve.some(([at]) => at === NOW)).toBe(true);
  });

  it('is a line of a few hundred points, however many answers it has', () => {
    const many = Array.from({ length: 400 }, (_, i) => answer(1200 - i * 3, 3));
    const size = JSON.stringify(memoryOf(many)).length;

    expect(memoryOf(many)?.curve.length).toBeLessThan(1000);
    expect(size).toBeLessThan(30_000);
  });

  it('begins again where the card was started over', () => {
    const again = [...answers, answer(6, 0), answer(5, 4), answer(3, 3)];
    expect(memoryOf(again, leftBy([answer(5, 4), answer(3, 3)]))?.curve[0]?.[0]).toBe(NOW - 5 * DAY);
    // One that came already learned begins there.
    const learned = [answer(6, 0, 30)];
    expect(memoryOf(learned, { ...leftBy([answer(6, 4)]) })?.curve[0]).toEqual([NOW - 6 * DAY, 1]);
  });

  it('is told once it comes back in days, and not without answers', () => {
    expect(memoryOf([])).toBeNull();
    expect(memoryOf([answer(0.001, 1)])).toBeNull();
    expect(memoryOf([], leftBy(answers))).toBeNull();
  });
});
