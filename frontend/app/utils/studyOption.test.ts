import { describe, expect, test } from 'vitest';
import { settings, studyDeck, studySource } from '../../test/study-fixtures';
import { reviewsAhead } from './reviewsAhead';
import { isOwnWay, isSameSetting, usualOf } from './studyOption';
import { isSettingPart } from './studySettingParts';

test('a deck has its own way only of what is not the same as in the settings', () => {
  const usual = usualOf(settings({ newPerDay: 10, options: { learningSteps: [1, 10] } as never }));
  expect(isOwnWay({}, usual, 'newPerDay')).toBe(false);
  expect(isOwnWay({ newPerDay: 10, learningSteps: [1, 10] }, usual, 'newPerDay')).toBe(false);
  expect(isOwnWay({ newPerDay: 10, learningSteps: [1, 10] }, usual, 'learningSteps')).toBe(false);
  expect(isOwnWay({ newPerDay: 0, learningSteps: [10] }, usual, 'newPerDay')).toBe(true);
  expect(isOwnWay({ newPerDay: 0, learningSteps: [10] }, usual, 'learningSteps')).toBe(true);
  expect(isSameSetting([1, 10], [10, 1])).toBe(false);
});

test('an address can only open what has a window', () => {
  expect(
    ['look', 'shows', 'sound', 'days', 'advanced', 'slipping', 'keys', 'breaks', 'anki', 'data'].every(isSettingPart),
  ).toBe(true);
  expect(['', 'dates', 'reminder', 'toString'].some(isSettingPart)).toBe(false);
});

describe('about how many reviews a day', () => {
  const usual = settings({ newPerDay: 10 });
  const deck = (own: Parameters<typeof studyDeck>[0] = {}) =>
    studyDeck({ settings: {}, sources: [studySource()], ...own });
  const ahead = (...decks: Array<ReturnType<typeof deck>>) => reviewsAhead(usual, decks);

  test('are those of the new words that all the decks bring', () => {
    const one = ahead();
    expect(one).toBeGreaterThan(50);
    expect(ahead(deck())).toBe(one);
    // A deck without anything to learn from brings none.
    expect(ahead(deck(), deck({ settings: { newPerDay: 50 }, sources: [] }))).toBe(one);
    expect(ahead(deck(), deck())).toBe(ahead(deck({ settings: { newPerDay: 20 } })));
    expect(ahead(deck({ settings: { newPerDay: 0 } }))).toBe(0);
  });

  test('are more for a deck that wants to remember more, and no more than each one has at most', () => {
    const own = ahead(deck({ settings: { retention: 0.95 } }));
    expect(own).toBeGreaterThan(ahead(deck()));
    expect(ahead(deck(), deck({ settings: { retention: 0.95 } }))).toBeCloseTo(own + ahead(deck()), 5);
    expect(ahead(deck({ settings: { maxReviews: 5 } }), deck({ settings: { maxReviews: 7 } }))).toBe(12);
    // One without a limit has room for all of them.
    expect(ahead(deck({ settings: { maxReviews: 5 } }), deck())).toBe(ahead(deck(), deck()));
  });
});
