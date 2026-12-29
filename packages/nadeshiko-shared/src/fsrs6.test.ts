import { FSRS6Algorithm, FSRS6_DEFAULT_WEIGHTS as REFERENCE_WEIGHTS, FSRS6_MODEL_BOUNDS } from 'ts-fsrs/models/fsrs-6';
import { describe, expect, it } from 'vitest';
import {
  FSRS6_DEFAULT_WEIGHTS,
  fsrs6FromInterval,
  fsrs6Interval,
  fsrs6Next,
  fsrs6Retrievability,
  readFsrs6Weights,
  ankiFsrs6Weights,
  type Fsrs6Memory,
  type Fsrs6Rating,
} from './fsrs6';

/** Histories and what Anki 26.11 (`compute_memory_state`) makes of them: `seconds since the first:rating`. */
const FROM_ANKI: Array<[history: string, stability: number, difficulty: number]> = [
  ['0:3 600:3 2592000:1 3715200:3 8899200:3 8985600:3', 41.67788, 7.35578],
  ['0:3 172800:3 1296000:3 1296600:3 1297200:2 1555200:4 2246400:1 2247000:3 2937600:3 3369600:3', 18.31847, 7.63605],
  ['0:2 600:1 1123200:2 1555200:4 1814400:4', 16.04722, 8.02338],
  ['0:3 259200:1 259800:1 432000:4 3024000:3 3110400:1', 1.16828, 9.59387],
  ['0:4 86400:4 2678400:3 2764800:4 3888000:3', 153.14276, 1.0],
  ['0:3 172800:3 604800:1 864000:3 1036800:3 1037400:2 1728000:3 1728600:4 2419200:3 3110400:1', 2.21049, 9.19788],
  ['0:4 172800:3 173400:3 2764800:3', 102.69518, 1.0],
  ['0:3 600:3 1123200:1 1123800:3 1124400:2 1125000:3 11491200:1 11750400:2', 1.41201, 9.58986],
  ['0:4 600:3 259200:4', 34.6143, 1.0],
  ['0:4 691200:3 691800:3 11059200:3', 267.436, 1.0],
  ['0:2 600:4 172800:3 259200:3', 13.48943, 3.44765],
  ['0:3 691200:3 691800:3 692400:3', 22.76819, 2.09746],
  ['0:3 172800:3 432000:3 1555200:2 1987200:3 2073600:3', 63.45612, 4.72469],
  ['0:1 2592000:3 12960000:3 12960600:3 13219200:3 13651200:4 24019200:3', 220.68466, 5.13051],
  ['0:3 2592000:3 2592600:4 12960000:1 13392000:1 15984000:2 16675200:3', 7.76466, 9.31261],
  ['0:4 600:3 432000:3', 29.73359, 1.0],
];

/** A small seeded generator, so a failure can be run again. */
function randomFrom(seed: number) {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1_103_515_245) + 12_345) & 0x7fffffff;
    return state / 0x7fffffff;
  };
}

describe('FSRS-6', () => {
  it.each(FROM_ANKI)('agrees with Anki on %s', (history, stability, difficulty) => {
    let memory: Fsrs6Memory | null = null;
    let last = 0;
    for (const step of history.split(' ')) {
      const [seconds = 0, rating] = step.split(':').map(Number);
      // The first review is at 06:00 of a day that starts at 00:00.
      const day = Math.floor((seconds + 6 * 3600) / 86_400);
      memory = fsrs6Next(FSRS6_DEFAULT_WEIGHTS, memory, day - last, rating as Fsrs6Rating);
      last = day;
    }
    // Anki computes with 32-bit floats.
    expect(Math.abs((memory?.stability ?? 0) / stability - 1)).toBeLessThan(2e-4);
    expect(memory?.difficulty).toBeCloseTo(difficulty, 3);
  });

  it('agrees with ts-fsrs over random histories and weights', () => {
    const random = randomFrom(73);
    for (let round = 0; round < 300; round++) {
      const weights = REFERENCE_WEIGHTS.map((w, i) => (i === 7 ? w : w * (0.9 + random() * 0.2)));
      const reference = new FSRS6Algorithm(weights, true, FSRS6_MODEL_BOUNDS);
      let ours: Fsrs6Memory | null = null;
      let theirs: Fsrs6Memory | null = null;
      for (let i = 0; i < 12; i++) {
        const rating = (1 + Math.floor(random() * 4)) as Fsrs6Rating;
        const elapsed = i === 0 || random() < 0.25 ? 0 : Math.ceil(random() * 90);
        ours = fsrs6Next(weights, ours, elapsed, rating);
        theirs = reference.next_state(theirs, elapsed, rating) as Fsrs6Memory;
        expect(Math.abs(ours.stability / theirs.stability - 1)).toBeLessThan(1e-4);
        expect(ours.difficulty).toBeCloseTo(theirs.difficulty, 5);
      }
      const interval = Math.max(1, Math.round(fsrs6Interval(weights, ours?.stability ?? 1, 0.9)));
      expect(Math.abs(interval - reference.next_interval(theirs?.stability ?? 1, 0.9))).toBeLessThanOrEqual(1);
    }
  });

  it('gives an interval equal to the stability at 90% and a longer one when the reader accepts forgetting more', () => {
    expect(fsrs6Interval(FSRS6_DEFAULT_WEIGHTS, 30, 0.9)).toBeCloseTo(30, 6);
    expect(fsrs6Interval(FSRS6_DEFAULT_WEIGHTS, 30, 0.8)).toBeGreaterThan(60);
    expect(fsrs6Retrievability(FSRS6_DEFAULT_WEIGHTS, 30, 30)).toBeCloseTo(0.9, 6);
  });

  it('starts an imported card from its interval', () => {
    const memory = fsrs6FromInterval(FSRS6_DEFAULT_WEIGHTS, 40, 2.5, 0.9);
    expect(memory.stability).toBeCloseTo(40, 6);
    expect(memory.difficulty).toBeGreaterThan(1);
    expect(memory.difficulty).toBeLessThan(10);
  });

  it('takes 21 weights, converts the 19 of FSRS-5 and refuses the rest', () => {
    expect(readFsrs6Weights([...FSRS6_DEFAULT_WEIGHTS])).toEqual([...FSRS6_DEFAULT_WEIGHTS]);
    expect(readFsrs6Weights(FSRS6_DEFAULT_WEIGHTS.slice(0, 19))?.slice(19)).toEqual([0, 0.5]);
    expect(readFsrs6Weights([1, 2, 3])).toBeNull();
    expect(readFsrs6Weights(FSRS6_DEFAULT_WEIGHTS.map((w, i) => (i === 4 ? 99 : w)))).toBeNull();
    expect(readFsrs6Weights('0.2')).toBeNull();
  });

  it('takes those of an old Anki preset as Anki does, one inside its bounds each', () => {
    const last = [...FSRS6_DEFAULT_WEIGHTS.slice(0, 19)];
    expect(ankiFsrs6Weights(last)).toEqual([...last, 0, 0.5]);
    // The optimiser of FSRS-5 often wrote 0 for this one, and people write their own.
    expect(ankiFsrs6Weights(last.map((w, i) => (i === 7 ? 0 : i === 3 ? 150 : w)))?.slice(3, 8)).toEqual([
      100, 6.4133, 0.8334, 3.0194, 0.001,
    ]);
    for (const none of [undefined, [], [1, 2, 3], last.map(() => 'x')]) expect(ankiFsrs6Weights(none)).toBeNull();
  });

  it('goes on from the weights of FSRS-4.5 like Anki 26.11', () => {
    const old = [0.4, 0.6, 2.4, 5.8, 4.93, 0.94, 0.86, 0.01, 1.49, 0.14, 0.94, 2.18, 0.05, 0.34, 1.26, 0.29, 2.61];
    const weights = ankiFsrs6Weights(old) ?? [];
    // It keeps three decimals of a card's difficulty.
    expect(fsrs6Next(weights, null, 0, 3).difficulty).toBeCloseTo(5.366, 3);
    const kept = { stability: 2.4, difficulty: 5.366 };
    const [good, easy] = ([3, 4] as const).map((rating) => fsrs6Next(weights, kept, 0, rating));
    expect(good?.difficulty).toBeCloseTo(5.35224, 4);
    expect(easy?.difficulty).toBeCloseTo(4.65899, 4);
    expect(easy?.stability).toBeCloseTo(2.4, 6);
  });
});
