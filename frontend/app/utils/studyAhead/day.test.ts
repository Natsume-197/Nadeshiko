import { usualWeights } from '@brigadasos/nadeshiko-shared/fsrs';
import { MAX_INTERVAL_DAYS } from '@brigadasos/nadeshiko-shared/study';
import { dayAhead, reviewsAhead, USUAL_PACE } from '@brigadasos/nadeshiko-shared/studyPace';
import { describe, expect, test } from 'vitest';
import { settings, studyDeck, studySource } from '../../../test/study-fixtures';
import type { StudyOptions } from '../study';
import { askDay, decksAhead, followsRetention, workOut } from './day';

const usual = settings({ newPerDay: 10 });
const deck = (own: Parameters<typeof studyDeck>[0] = {}) =>
  studyDeck({ settings: {}, sources: [studySource()], ...own });

describe('about how many reviews a day', () => {
  const ahead = (...decks: Array<ReturnType<typeof deck>>) => reviewsAhead(decksAhead(usual, decks));

  test('are those of the new words of a day, however many decks share them', () => {
    const one = ahead();
    expect(one).toBeGreaterThan(50);
    expect(ahead(deck())).toBe(one);
    // A deck without anything to learn from brings none.
    expect(ahead(deck(), deck({ settings: { newPerDay: 50 }, sources: [] }))).toBe(one);
    expect(ahead(deck(), deck())).toBe(one);
    expect(ahead(deck({ settings: { newPerDay: 50 } }))).toBe(one);
    expect(ahead(deck({ settings: { newPerDay: 4 } }))).toBeLessThan(one);
    expect(Math.abs(ahead(deck({ settings: { newPerDay: 4 } }), deck()) - one)).toBeLessThan(2);
    expect(ahead(deck({ settings: { newPerDay: 0 } }))).toBe(0);
  });

  test('are more for a deck that wants to remember more, and no more than each one has at most', () => {
    const own = ahead(deck({ settings: { retention: 0.95 } }));
    expect(own).toBeGreaterThan(ahead(deck()));
    const half = { newPerDay: 5 };
    const both = ahead(deck({ settings: half }), deck({ settings: { retention: 0.95 } }));
    expect(Math.abs(both - (own + ahead(deck())) / 2)).toBeLessThan(2);
    expect(ahead(deck({ settings: { ...half, maxReviews: 5 } }), deck({ settings: { maxReviews: 7 } }))).toBe(12);
    // As on the day itself, the room for reviews of one deck is not for the others.
    expect(ahead(deck({ settings: { ...half, maxReviews: 5 } }), deck())).toBe(5 + ahead(deck({ settings: half })));
  });
});

test('each deck goes by the memory, the steps and the longest wait of the reader, or by its own', () => {
  const weights = usualWeights(6).map((one) => one * 1.01);
  const options = { maxReviews: 80, learningSteps: [1, 10], relearningSteps: [5], longestWait: 60 } as StudyOptions;
  const now = settings({ newPerDay: 10, retention: 0.85, weights, options });
  const [same, own] = decksAhead(now, [
    deck({ settings: { newPerDay: 6 } }),
    deck({ settings: { newPerDay: 3, retention: 0.95, maxReviews: 0, learningSteps: [] } }),
  ]);
  const rules = { weights, retention: 0.85, learningSteps: [1, 10], relearningSteps: [5], maxIntervalDays: 60 };
  expect(same).toMatchObject({ newPerDay: 6, maxReviews: 80, rules });
  expect(own).toMatchObject({ newPerDay: 3, maxReviews: 0, rules: { ...rules, retention: 0.95, learningSteps: [] } });

  const [plain] = decksAhead(settings({ options: { fsrs: 7 } as StudyOptions }), []);
  expect(plain?.rules).toMatchObject({ weights: usualWeights(7), maxIntervalDays: MAX_INTERVAL_DAYS });
});

test('the retention of the settings says nothing of decks that all have their own', () => {
  const own = deck({ settings: { retention: 0.95 } });
  const few = deck({ settings: { retention: 0.95, newPerDay: 4 } });
  const follows = (...decks: Array<ReturnType<typeof deck>>) => followsRetention(usual, decks);
  expect([follows(), follows(deck()), follows(few, deck())]).toEqual([true, true, true]);
  expect(follows(own)).toBe(false);
  expect(follows(own, deck({ sources: [] }))).toBe(false);
  // The first one takes all the new words of the day.
  expect(follows(own, deck())).toBe(false);
});

test('a day asked as text is the same day', () => {
  const decks = decksAhead(usual, [deck(), deck({ settings: { maxReviews: 20 } })]);
  const pace = { ...USUAL_PACE, review: 14 };
  expect(workOut(askDay(decks, pace))).toEqual(dayAhead(decks, pace));
});
