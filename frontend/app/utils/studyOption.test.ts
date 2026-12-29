import { expect, test } from 'vitest';
import { settings } from '../../test/study-fixtures';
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
