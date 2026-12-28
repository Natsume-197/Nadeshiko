import {
  FSRS7_DEFAULT_WEIGHTS as REFERENCE_WEIGHTS,
  FSRS7_MODEL_BOUNDS,
  FSRS7Algorithm,
  FSRS7ParameterBounds,
} from 'ts-fsrs/models/fsrs-7';
import { describe, expect, it } from 'vitest';
import {
  FSRS7_DEFAULT_WEIGHTS,
  fsrs7FromInterval,
  fsrs7Interval,
  fsrs7Next,
  fsrs7Retrievability,
  readFsrs7Weights,
  type Fsrs7Memory,
  type Fsrs7Rating,
} from './fsrs7';

/** Histories (`seconds since the first:rating`) and what `fsrs-rs` makes of them: both memories, the difficulty and the
 * days until recall falls to 90%. */
const FROM_FSRS_RS: Array<[history: string, slow: number, fast: number, difficulty: number, days: number]> = [
  ['0:3 1605600:3 1606800:3 2222400:3 3626400:1 3632400:3', 6.40205, 18.37008, 8.946758, 1.570709],
  ['0:3 1200:1 2607600:4 3532800:2 6373200:1 6375000:1', 0.779548, 0.07599453, 9.836035, 0.0001026988],
  ['0:3 3600:3 2880000:4 2883600:3 3232800:2 5724000:3 5729400:3', 59.34517, 1141.043, 4.54851, 148.0726],
  ['0:1 2106000:2 4071600:3 7045200:3 7686000:4 9385200:3 9391200:1', 6.034283, 0.4363846, 9.535911, 0.4479236],
  ['0:3 7200:3 14400:3', 8.592521, 131.8512, 3.46504, 19.22472],
  ['0:4 39600:3 43800:3 2128200:3', 37.99806, 784.604, 1, 222.4658],
  ['0:2 2944800:2 2950800:1 5341200:2 7022400:3 7027200:1 8100000:3', 4.254966, 18.69944, 9.752378, 0.5064884],
  [
    '0:1 788400:1 794400:1 3562800:3 4639200:1 4642800:3 6093600:4 6094200:1',
    0.6362378,
    0.2569528,
    9.767123,
    0.0002816378,
  ],
  [
    '0:1 2732400:3 3769200:1 6976800:3 8146800:1 8148000:3 8149800:2 10068600:3 10709400:3',
    8.366055,
    132.2625,
    9.344841,
    2.951308,
  ],
  [
    '0:1 3128400:1 4046400:1 4690800:3 6393600:1 9284400:3 10080000:3 10764000:2',
    5.934158,
    153.7245,
    9.272593,
    1.89935,
  ],
  ['0:4 1090800:3 3992400:3 3993600:3 5113200:3 5455200:3', 76.3313, 1784.662, 1, 474.5773],
  ['0:1 381600:3 1785600:2 3556800:1 3563400:1 3570000:3 3573000:3 5898600:4', 3.824922, 82.83701, 9.262449, 0.8382932],
];

/** A small seeded generator, so a failure can be run again. */
function randomFrom(seed: number) {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1_103_515_245) + 12_345) & 0x7fffffff;
    return state / 0x7fffffff;
  };
}

/** How far apart two numbers are, as a share of the second. */
const apart = (one: number, other: number) => Math.abs(one / other - 1);

describe('FSRS-7', () => {
  it.each(FROM_FSRS_RS)('agrees with fsrs-rs on %s', (history, slow, fast, difficulty, days) => {
    let memory: Fsrs7Memory | null = null;
    let last = 0;
    for (const step of history.split(' ')) {
      const [seconds = 0, rating] = step.split(':').map(Number);
      memory = fsrs7Next(FSRS7_DEFAULT_WEIGHTS, memory, (seconds - last) / 86_400, rating as Fsrs7Rating);
      last = seconds;
    }
    if (!memory) throw new Error('Expected a memory');
    // It computes with 32-bit floats.
    expect(apart(memory.slow, slow)).toBeLessThan(2e-4);
    expect(apart(memory.fast, fast)).toBeLessThan(2e-4);
    expect(memory.difficulty).toBeCloseTo(difficulty, 3);
    expect(apart(fsrs7Interval(FSRS7_DEFAULT_WEIGHTS, memory, 0.9), days)).toBeLessThan(5e-3);
  });

  it('agrees with ts-fsrs over random histories and weights', () => {
    const random = randomFrom(74);
    const bounds = FSRS7ParameterBounds();
    for (let round = 0; round < 300; round++) {
      const weights = REFERENCE_WEIGHTS.map((w, i) => {
        const [min, max] = bounds[i] ?? [0, 0];
        return Math.min(max, Math.max(min, w * (0.9 + random() * 0.2)));
      });
      const reference = new FSRS7Algorithm(weights, FSRS7_MODEL_BOUNDS);
      let ours: Fsrs7Memory | null = null;
      let theirs: ReturnType<typeof reference.next_state> | null = null;
      for (let i = 0; i < 12; i++) {
        const rating = (1 + Math.floor(random() * 4)) as Fsrs7Rating;
        const elapsed = i === 0 ? 0 : random() < 0.4 ? random() / 10 : random() * 90;
        ours = fsrs7Next(weights, ours, elapsed, rating);
        theirs = reference.next_state(theirs, elapsed, rating);
        expect(apart(ours.slow, theirs.stability)).toBeLessThan(1e-3);
        expect(apart(ours.fast, theirs.stabilityFast)).toBeLessThan(1e-3);
        expect(ours.difficulty).toBeCloseTo(theirs.difficulty, 5);
        const later = random() * 200;
        const state = { stability: ours.slow, stabilityFast: ours.fast, difficulty: ours.difficulty };
        expect(fsrs7Retrievability(weights, ours, later)).toBeCloseTo(reference.curve(later, state).retrievability, 6);
        for (const retention of [0.8, 0.9, 0.97]) {
          const days = fsrs7Interval(weights, ours, retention);
          // One that is lost within a second has no shorter interval.
          if (reference.curve(1 / 86_400, state).retrievability <= retention) {
            expect(days).toBeCloseTo(1 / 86_400, 8);
            continue;
          }
          // The reference stops looking at a tenth of a point of recall, and what it gives is a day of that curve.
          expect(reference.curve(days, state).retrievability).toBeCloseTo(retention, 5);
          expect(reference.curve(reference.next_interval(state, retention), state).retrievability).toBeCloseTo(
            fsrs7Retrievability(weights, ours, days),
            2,
          );
        }
      }
    }
  });

  it('learns from an answer minutes later, which a failure long after does not take away whole', () => {
    const first = fsrs7Next(FSRS7_DEFAULT_WEIGHTS, null, 0, 3);
    const again = fsrs7Next(FSRS7_DEFAULT_WEIGHTS, first, 10 / 1440, 3);
    const days = (memory: Fsrs7Memory) => fsrs7Interval(FSRS7_DEFAULT_WEIGHTS, memory, 0.9);
    expect(days(again)).toBeGreaterThan(days(first));
    expect(days(fsrs7Next(FSRS7_DEFAULT_WEIGHTS, again, 30, 1))).toBeLessThan(1);
  });

  it('starts an imported card from its interval', () => {
    for (const [interval, retention] of [
      [1, 0.9],
      [40, 0.9],
      [40, 0.8],
      [3000, 0.95],
    ] as const) {
      const memory = fsrs7FromInterval(FSRS7_DEFAULT_WEIGHTS, interval, retention);
      expect(apart(fsrs7Interval(FSRS7_DEFAULT_WEIGHTS, memory, retention), interval)).toBeLessThan(1e-4);
      expect(memory.difficulty).toBe(5);
    }
  });

  it('takes 34 weights inside their bounds, and those of no other version', () => {
    expect([...FSRS7_DEFAULT_WEIGHTS]).toEqual([...REFERENCE_WEIGHTS]);
    expect(readFsrs7Weights([...FSRS7_DEFAULT_WEIGHTS])).toEqual([...FSRS7_DEFAULT_WEIGHTS]);
    expect(readFsrs7Weights(FSRS7_DEFAULT_WEIGHTS.map(String))).toEqual([...FSRS7_DEFAULT_WEIGHTS]);
    expect(readFsrs7Weights(FSRS7_DEFAULT_WEIGHTS.map(Math.fround))).toHaveLength(34);
    expect(readFsrs7Weights(FSRS7_DEFAULT_WEIGHTS.slice(0, 21))).toBeNull();
    expect(readFsrs7Weights(FSRS7_DEFAULT_WEIGHTS.map((w, i) => (i === 4 ? 99 : w)))).toBeNull();
    // A better answer cannot start with less memory than a worse one.
    expect(readFsrs7Weights(FSRS7_DEFAULT_WEIGHTS.map((w, i) => (i === 2 ? 1 : w)))).toBeNull();
    expect(readFsrs7Weights('0.2')).toBeNull();
  });
});
