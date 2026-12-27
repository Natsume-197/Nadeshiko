import { expect, test } from 'vitest';
import { recallAt, recallPaths } from './recallCurve';

const DAY = 86_400_000;
/** Answered on day 0, and again on day 10, when it was at 80 %. Today is day 15. */
const memory = {
  goal: 0.9,
  now: 15 * DAY,
  curve: [
    [0, 1],
    [10 * DAY, 0.8],
    [10 * DAY, 1],
    [20 * DAY, 0.9],
  ] as Array<[number, number]>,
};

test('says how likely it was between two of its points', () => {
  expect(recallAt(memory.curve, 5 * DAY)).toBeCloseTo(0.9);
  expect(recallAt(memory.curve, 15 * DAY)).toBeCloseTo(0.95);
});

test('the moment of an answer is after it, and out of the curve it is as at its ends', () => {
  expect(recallAt(memory.curve, 10 * DAY)).toBe(1);
  expect(recallAt(memory.curve, -DAY)).toBe(1);
  expect(recallAt(memory.curve, 30 * DAY)).toBe(0.9);
  expect(recallAt([], 0)).toBe(0);
});

test('what has been and what is to come meet today', () => {
  const { past, ahead, now, nowUp, up } = recallPaths(memory);
  expect(now).toBeCloseTo(0.75);
  expect(nowUp).toBeCloseTo(up(0.95));
  const meeting = `750.0 ${((1 - up(0.95)) * 100).toFixed(2)}`;
  expect(past.startsWith('M0.0 0.00L500.0')).toBe(true);
  expect(past.endsWith(meeting)).toBe(true);
  expect(ahead.startsWith(`M${meeting}L1000.0`)).toBe(true);
});

test('it leaves room under the lowest it was, and never goes out of its box', () => {
  const { up, lines } = recallPaths(memory);
  expect(up(1)).toBe(1);
  expect(up(0.8)).toBeGreaterThan(0.1);
  expect(lines.map(({ recall, goal }) => [recall, goal])).toEqual([
    [1, false],
    [0.9, true],
  ]);
});

test('far below what they want, one more line says how far', () => {
  const { lines, up } = recallPaths({
    ...memory,
    curve: [
      [0, 1],
      [20 * DAY, 0.42],
    ],
  });
  expect(lines.map(({ recall }) => recall)).toEqual([1, 0.9, 0.5]);
  expect(up(0.42)).toBeGreaterThan(0);
});

test('a card answered a moment ago has a curve too', () => {
  const { past, now } = recallPaths({ goal: 0.9, now: 0, curve: [[0, 1]] });
  expect(now).toBe(0);
  expect(past).not.toContain('NaN');
});
