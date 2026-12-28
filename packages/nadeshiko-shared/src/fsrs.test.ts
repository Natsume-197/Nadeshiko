import { describe, expect, it } from 'vitest';
import {
  daysUntil,
  type Memory,
  memoryFromInterval,
  nextMemory,
  type Rating,
  readWeights,
  recallAfter,
  usualWeights,
  versionOf,
} from './fsrs';

const SIX = usualWeights(6);
const SEVEN = usualWeights(7);

/** A card after these answers, each so many days after the one before. */
const after = (weights: readonly number[], answers: ReadonlyArray<[days: number, rating: Rating]>): Memory | null =>
  answers.reduce<Memory | null>((memory, [days, rating]) => nextMemory(weights, memory, days, rating), null);

const memoryAfter = (weights: readonly number[], ...answers: Array<[days: number, rating: Rating]>): Memory => {
  const memory = after(weights, answers);
  if (!memory) throw new Error('Expected a memory');
  return memory;
};

describe('the memory of a card', () => {
  it('goes by the version its weights are of', () => {
    expect([versionOf(SIX), versionOf(SEVEN)]).toEqual([6, 7]);
    expect(readWeights([...SIX])).toEqual([...SIX]);
    expect(readWeights([...SEVEN])).toEqual([...SEVEN]);
    expect(readWeights(SIX.slice(0, 19))).toHaveLength(21);
    for (const none of [null, [], SEVEN.slice(0, 30), [...SIX, 1]]) expect(readWeights(none)).toBeNull();
  });

  it.each([
    ['FSRS-6', SIX],
    ['FSRS-7', SEVEN],
  ])('says in days when recall falls to 90%% (%s)', (_name, weights) => {
    const memory = memoryAfter(weights, [0, 3], [4, 3], [15, 3]);
    expect(recallAfter(weights, memory, memory.stability)).toBeCloseTo(0.9, 5);
    expect(daysUntil(weights, memory, 0.9)).toBeCloseTo(memory.stability, 3);
    expect(daysUntil(weights, memory, 0.8)).toBeGreaterThan(memory.stability * 1.5);
    expect(recallAfter(weights, memory, 0)).toBeGreaterThan(0.999);
  });

  it('keeps the days and the difficulty of a card when its reader changes version', () => {
    const six = memoryAfter(SIX, [0, 3], [4, 3], [15, 3], [40, 1], [2, 3]);
    expect(daysUntil(SEVEN, six, 0.9)).toBeCloseTo(six.stability, 3);
    expect(recallAfter(SEVEN, six, six.stability)).toBeCloseTo(0.9, 5);
    const there = nextMemory(SEVEN, six, six.stability, 3);
    expect(there.stability).toBeGreaterThan(six.stability);
    expect(there.traces).toBeTruthy();

    // And back, where nothing of FSRS-7 is left behind.
    expect(daysUntil(SIX, there, 0.9)).toBeCloseTo(there.stability, 5);
    expect(nextMemory(SIX, there, 10, 3).traces).toBeUndefined();
  });

  it('starts a card without its reviews from its interval', () => {
    for (const weights of [SIX, SEVEN]) {
      const memory = memoryFromInterval(weights, 40, 2.5, 0.9);
      expect(memory.stability).toBeCloseTo(40, 2);
      expect(daysUntil(weights, memory, 0.9)).toBeCloseTo(40, 2);
    }
  });

  it('never gives FSRS-6 less than it takes', () => {
    const lost = memoryAfter(SEVEN, [0, 1], [0.001, 1], [0.001, 1]);
    expect(lost.stability).toBeGreaterThanOrEqual(0.001);
    expect(Number.isFinite(nextMemory(SIX, lost, 1, 3).stability)).toBe(true);
  });
});
