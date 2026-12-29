import { describe, expect, it } from 'vitest';
import { START_LEVELS } from './startLevels';
import { estimateKnown, listsKnown, sentencesFollowed, type TestAnswer } from './wordTest';

/** Words from the common to the rare, as the test asks them around somebody's level. */
const ASKED = [
  300, 450, 600, 700, 800, 950, 1_100, 1_300, 1_600, 1_900, 2_300, 2_800, 3_400, 4_200, 5_200, 6_500, 8_000,
];

/** What somebody answers who knows the words up to this rank and no other. */
const upTo = (rank: number, ranks: readonly number[] = ASKED): TestAnswer[] =>
  ranks.map((one) => ({ rank: one, known: one <= rank }));
const madeUp = (known: boolean): TestAnswer => ({ rank: 900, known, madeUp: true });

describe('estimateKnown', () => {
  it('says what their level says before any answer', () => {
    for (const { id, rank } of START_LEVELS) expect(estimateKnown(id, []).rank / rank).toBeCloseTo(1, 1);
  });

  it('comes close to what they know, whatever level they chose', () => {
    for (const real of [600, 1_200, 2_500, 5_000]) {
      for (const { id } of START_LEVELS) {
        const { rank } = estimateKnown(id, upTo(real));
        expect(rank / real, `${id} who knows ${real}`).toBeGreaterThan(0.6);
        expect(rank / real, `${id} who knows ${real}`).toBeLessThan(1.6);
      }
    }
  });

  it('goes up with every word they know and down with every one they do not', () => {
    const before = estimateKnown('n4', upTo(1_500, [900, 1_900])).rank;
    const rankAfter = (known: boolean) =>
      estimateKnown('n4', [...upTo(1_500, [900, 1_900]), { rank: 1_600, known }]).rank;
    expect(rankAfter(true)).toBeGreaterThan(before);
    expect(rankAfter(false)).toBeLessThan(before);
  });

  it('shows more of the common words than of the rare ones', () => {
    const { bars } = estimateKnown('n4', upTo(1_500));
    expect(bars).toHaveLength(6);
    expect(bars).toEqual([...bars].sort((a, b) => b - a));
    for (const bar of bars) {
      expect(bar).toBeGreaterThan(0);
      expect(bar).toBeLessThan(1);
    }
  });

  it('believes less whoever knows a word that does not exist, and not at all from the second', () => {
    const all = ASKED.map((rank) => ({ rank, known: true }));
    const honest = estimateKnown('n5', [...all, madeUp(false), madeUp(false), madeUp(false)]);
    const once = estimateKnown('n5', [...all, madeUp(true), madeUp(false), madeUp(false)]);
    const twice = estimateKnown('n5', [...all, madeUp(true), madeUp(true), madeUp(false)]);
    expect(honest.believed).toBe(true);
    expect(once.believed).toBe(true);
    expect(once.rank).toBeLessThan(honest.rank);
    expect(twice.believed).toBe(false);
    // Nothing they said counts, so they stay at their level.
    expect(twice.rank / 800).toBeCloseTo(1, 1);
  });

  it('does not leave them with nothing for it', () => {
    const half = ASKED.map((rank, i) => ({ rank, known: i % 2 === 0 }));
    expect(estimateKnown('n4', [...half, madeUp(true), madeUp(true), madeUp(true)]).rank).toBeGreaterThan(300);
  });

  it('keeps what they say they do not know, even then', () => {
    const none = ASKED.map((rank) => ({ rank, known: false }));
    expect(estimateKnown('n3', [...none, madeUp(true), madeUp(true)]).rank).toBeLessThan(700);
  });
});

describe('listsKnown', () => {
  it('counts the lists of the level they chose while the test does not say far less', () => {
    expect(listsKnown('n4', 1_500)).toEqual(['jlpt-n5', 'jlpt-n4']);
    expect(listsKnown('n4', 950)).toEqual(['jlpt-n5', 'jlpt-n4']);
    expect(listsKnown('n4', 700)).toEqual(['jlpt-n5']);
    expect(listsKnown('n5', 300)).toEqual([]);
  });

  it('adds those of a level above once they are there', () => {
    expect(listsKnown('n5', 1_400)).toEqual(['jlpt-n5']);
    expect(listsKnown('n5', 1_500)).toEqual(['jlpt-n5', 'jlpt-n4']);
    expect(listsKnown('n5', 9_000)).toEqual(['jlpt-n5', 'jlpt-n4', 'jlpt-n3', 'jlpt-n2']);
  });
});

describe('sentencesFollowed', () => {
  it('grows with the words, and stops at what was measured', () => {
    expect(sentencesFollowed(0)).toBe(0);
    expect(sentencesFollowed(1_250)).toBe(34);
    expect(sentencesFollowed(1_850)).toBe(42);
    expect(sentencesFollowed(14_500)).toBe(88);
    expect(sentencesFollowed(60_000)).toBe(88);
  });
});
