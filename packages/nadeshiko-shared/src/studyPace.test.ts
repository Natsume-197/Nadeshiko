import { describe, expect, it } from 'vitest';
import { DEFAULT_RULES } from './study';
import { dayAhead, estimateMinutes, USUAL_PACE } from './studyPace';

describe('a day in three months', () => {
  const day = (newPerDay: number, retention = 0.9) => dayAhead(newPerDay, { ...DEFAULT_RULES, retention });

  it('brings six or seven reviews for each new word at the usual retention', () => {
    const { reviews, minutes } = day(10);
    expect(reviews).toBeGreaterThan(50);
    expect(reviews).toBeLessThan(75);
    expect(minutes).toBe(estimateMinutes(USUAL_PACE, reviews, 10));
  });

  it('grows with the words and with the retention, and is nothing without words', () => {
    expect(day(20).reviews).toBeCloseTo(2 * day(10).reviews, -1);
    expect(day(10, 0.95).reviews).toBeGreaterThan(day(10).reviews);
    expect(day(10, 0.8).reviews).toBeLessThan(day(10).reviews);
    expect(day(0)).toEqual({ reviews: 0, minutes: 0 });
  });

  it('is the same each time it is asked', () => {
    expect(day(7)).toEqual(day(7));
  });
});
