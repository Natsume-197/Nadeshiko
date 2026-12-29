import { describe, expect, it } from 'vitest';
import { usualWeights } from './fsrs';
import { DEFAULT_RULES, type StudyRules } from './study';
import { dayAhead, type DeckAhead, estimateMinutes, reviewsAhead, USUAL_PACE } from './studyPace';

describe('a day in three months', () => {
  const RETENTIONS = [0.75, 0.8, 0.85, 0.88, 0.9, 0.92, 0.95];
  const deck = (own: Partial<StudyRules> = {}, { newPerDay = 10, maxReviews = 0 } = {}): DeckAhead => ({
    newPerDay,
    maxReviews,
    rules: { ...DEFAULT_RULES, ...own },
  });
  const day = (newPerDay: number, retention = 0.9) => dayAhead([deck({ retention }, { newPerDay })]);
  const grows = (values: readonly number[]) => values.every((value, i) => i === 0 || value > (values[i - 1] as number));

  it('brings six or seven reviews for each new word at the usual retention', () => {
    const { reviews, minutes, isFull } = day(10);
    expect(reviews).toBeGreaterThan(50);
    expect(reviews).toBeLessThan(75);
    expect(Math.abs(minutes - estimateMinutes(USUAL_PACE, reviews, 10))).toBeLessThanOrEqual(1);
    expect(isFull).toBe(false);
  });

  it('grows with the words, and is nothing without them', () => {
    expect(day(20).reviews).toBeCloseTo(2 * day(10).reviews, -1);
    expect(day(20).recall).toBe(day(10).recall);
    for (const decks of [[], [deck({}, { newPerDay: 0 })]]) {
      expect(dayAhead(decks)).toEqual({ reviews: 0, minutes: 0, recall: 0, isFull: false });
    }
  });

  it.each([
    [6, [10]],
    [6, [1, 10, 1440]],
    [6, []],
    [7, [10]],
    [7, [1, 10, 1440]],
    [7, []],
  ] as const)(
    'has more reviews and more words known the more retention, with FSRS-%i and the steps %j',
    (version, learningSteps) => {
      const weights = usualWeights(version);
      const days = RETENTIONS.map((retention) =>
        dayAhead([deck({ weights, learningSteps, retention }, { newPerDay: 50 })]),
      );
      expect(days.map(({ reviews }) => reviews)).toSatisfy(grows);
      expect(days.map(({ minutes }) => minutes)).toSatisfy(grows);
      expect(days.map(({ recall }) => recall)).toSatisfy(grows);
      // A word is let down to the retention, and no further: on any day they know more than that.
      for (const [i, { recall }] of days.entries()) {
        expect(recall).toBeGreaterThan(RETENTIONS[i] as number);
        expect(recall).toBeLessThan(1);
      }
    },
  );

  it('goes at the pace of the reader, who fails more the less they ask for', () => {
    const slow = { review: 18, learning: 14, fresh: 40, failed: 0 };
    const [now, slower] = [dayAhead([deck({}, { newPerDay: 50 })]), dayAhead([deck({}, { newPerDay: 50 })], slow)];
    expect(slower.minutes / now.minutes).toBeCloseTo(2, 1);
    expect({ ...slower, minutes: now.minutes }).toEqual(now);

    const secondsPerReview = (retention: number) => {
      const { reviews, minutes } = dayAhead([deck({ retention }, { newPerDay: 200 })], { ...slow, fresh: 0 });
      return (minutes * 60) / reviews;
    };
    expect(secondsPerReview(0.75)).toBeGreaterThan(secondsPerReview(0.95) + 1);
  });

  it('has no more reviews than the most of a deck, and asking for more than fits is worse', () => {
    const limited = (retention: number, maxReviews: number) => dayAhead([deck({ retention }, { maxReviews })]);
    const [usual, more, most] = [limited(0.9, 40), limited(0.92, 40), limited(0.95, 40)];
    for (const one of [usual, more, most]) expect(one).toMatchObject({ reviews: 40, isFull: true });
    expect(most.minutes).toBeLessThan(day(10, 0.95).minutes);
    expect(usual.recall).toBeLessThan(day(10).recall);
    expect(most.recall).toBeLessThan(usual.recall);
    // The less that fits, the less they know.
    expect([10, 20, 30, 40, 50].map((max) => limited(0.95, max).recall)).toSatisfy(grows);
  });

  it('is the same with a limit that it does not reach, and nearly the same with one that it just does', () => {
    const free = day(10, 0.85);
    expect(dayAhead([deck({ retention: 0.85 }, { maxReviews: free.reviews + 1 })])).toEqual(free);
    const { recall, reviews, isFull } = dayAhead([deck({ retention: 0.85 }, { maxReviews: free.reviews - 1 })]);
    expect({ reviews, isFull }).toEqual({ reviews: free.reviews - 1, isFull: true });
    expect(Math.abs(recall - free.recall)).toBeLessThan(0.01);
  });

  it('is of all the decks, each one with its own limit', () => {
    const [few, all] = [deck({}, { maxReviews: 5 }), deck({ retention: 0.95 })];
    const both = dayAhead([few, all]);
    expect(both).toMatchObject({ reviews: 5 + dayAhead([all]).reviews, isFull: true });
    expect(both.recall).toBeCloseTo((dayAhead([few]).recall + dayAhead([all]).recall) / 2, 10);
    // One with more new words counts for more.
    const large = deck({ retention: 0.95 }, { newPerDay: 90 });
    expect(dayAhead([few, large]).recall).toBeGreaterThan(both.recall);
  });

  it('is the same each time it is asked, and so are its reviews alone', () => {
    for (const decks of [[deck()], [deck({ retention: 0.8 }), deck({}, { newPerDay: 7, maxReviews: 20 })]]) {
      expect(dayAhead(decks)).toEqual(dayAhead(decks));
      expect(reviewsAhead(decks)).toBe(dayAhead(decks).reviews);
    }
  });
});
