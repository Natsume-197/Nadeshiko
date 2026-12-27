import { expect, test } from 'vitest';
import { dateOf, daysBetween, historyOf, type ImportedReview } from './studyImport';

const DAY = 86_400_000;
const answers = (count: number): ImportedReview[] =>
  Array.from({ length: count }, (_, index) => [Date.UTC(2026, 0, 1) + index, 3, 0, 1]);

test('dates out of this world are no dates', () => {
  expect(dateOf(Date.UTC(2026, 11, 22) + 0.4)).toBe(Date.UTC(2026, 11, 22));
  expect(dateOf(0)).toBeUndefined();
  expect(dateOf(Date.UTC(9999, 11, 31))).toBeUndefined();
  expect(dateOf(undefined)).toBeUndefined();
});

test('whole days, one at least', () => {
  expect(daysBetween(0, 10 * DAY + DAY / 3)).toBe(10);
  expect(daysBetween(0, 60_000)).toBe(1);
});

test('a history is in order, and keeps its latest answers when it is endless', () => {
  const [first, second] = answers(2) as [ImportedReview, ImportedReview];
  expect(historyOf([second, first])).toEqual([first, second]);
  expect(historyOf([])).toBeUndefined();
  const long = historyOf(answers(2_001));
  expect(long).toHaveLength(2_000);
  expect(long?.[0]).toEqual(second);
});
