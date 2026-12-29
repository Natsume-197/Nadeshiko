import { clamp } from './fsrs6';

/**
 * FSRS-7, which a reader can choose instead of FSRS-6. It keeps two memories of a card: a slow one, of what lasts, and
 * a fast one, of what fades within days. So it also learns from the answers of one same day, and counts time in days
 * with their fraction.
 *
 * Written out here for the same reasons as `fsrs6.ts`. `fsrs7.test.ts` holds it to `ts-fsrs` and to values taken from
 * `fsrs-rs`, the library that both versions come from.
 */

export type Fsrs7Rating = 1 | 2 | 3 | 4;

export interface Fsrs7Memory {
  /** Stability of the slow memory and of the fast one, in days. Neither is the day recall falls to 90%: that comes out
   * of both. */
  slow: number;
  fast: number;
  /** 1 (easy) to 10 (hard). */
  difficulty: number;
}

export const FSRS7_DEFAULT_WEIGHTS: readonly number[] = [
  0.1104, 2.2395, 3.9221, 11.7841, 6.1686, 0.6457, 3.6807, 1.9795, 0, 1.3826, 0.7024, 0.5999, 0.8146, 0.6398, 1, 1.3207,
  0.6707, 3.8668, 0.4416, 0.0934, 1.8631, 0.6162, 1.0869, 0.1567, 0.0801, 0.2421, 0.9464, 0.1433, 0.7145, 0, 0.5667,
  0.3734, 0.5333, 0.3048,
];

/** Lowest and highest value of each weight. */
const WEIGHT_BOUNDS: ReadonlyArray<readonly [number, number]> = [
  [0.0001, 50],
  [0.0001, 100],
  [0.0001, 100],
  [0.0001, 100],
  [1, 10],
  [0.001, 4],
  [0.1, 4],
  [0, 4],
  [0, 1.2],
  [0.3, 3],
  [0.01, 1.5],
  [0.1, 1],
  [0, 3.5],
  [0, 1],
  [1, 7],
  [0, 4],
  [0, 2],
  [0.5, 6],
  [0.001, 1.5],
  [0.001, 1],
  [0, 5],
  [0, 1],
  [1, 7],
  [0.01, 0.25],
  [0.01, 0.95],
  [0.2, 0.85],
  [0.5, 0.99],
  [0.01, 1],
  [0.1, 1],
  [0, 0.9],
  [0.1, 1.1],
  [0, 1],
  [0, 0.6],
  [0, 0.6],
];
/** Each of these is never under the one before it. */
const GROWING = [1, 2, 3, 26];

/** A new fast memory starts at this share of the slow one, and a failure leaves it there at most. */
const FAST_SHARE = 0.8;
/** Where the weights of what an answer does to each memory begin. */
const SLOW = 7;
const FAST = 15;

const MIN_STABILITY = 0.0001;
const MAX_STABILITY = 36_500;
/** The shortest interval there is, a second. */
const MIN_DAYS = 1 / 86_400;
/** Halvings that leave a day, or a stability, right to one part in a million. */
const HALVINGS = 24;

const clampStability = (value: number) => clamp(value, MIN_STABILITY, MAX_STABILITY);

/** A usable set of 34 weights, or null. Those of other versions say nothing here. */
export function readFsrs7Weights(raw: unknown): number[] | null {
  if (!Array.isArray(raw) || raw.length !== WEIGHT_BOUNDS.length) return null;
  const weights = raw.map(Number);
  // They come from 32-bit floats, so a bound comes back as 0.10000000149.
  const ok = weights.every((value, i) => {
    const [min, max] = WEIGHT_BOUNDS[i] ?? [0, 0];
    const least = GROWING.includes(i) ? Math.max(min, weights[i - 1] ?? min) : min;
    return Number.isFinite(value) && value >= least - 1e-6 && value <= max + 1e-6;
  });
  return ok ? weights : null;
}

/** The weights by position, so no formula indexes a possibly missing entry. */
const reader = (weights: readonly number[]) => (index: number) => weights[index] ?? FSRS7_DEFAULT_WEIGHTS[index] ?? 0;

/** How the fast memory alone fades. */
function fastRecall(weights: readonly number[], stability: number): (days: number) => number {
  const w = reader(weights);
  const decay = -clamp(w(23) * stability ** (w(33) - 0.3), 0.01, 0.95);
  const scale = (Math.exp(Math.min(Math.log(w(25)) / decay, 60)) - 1) / stability;
  return (days) => (1 + scale * days) ** decay;
}

/** Chance (0 to 1) of recalling a card, by the days since its last review. */
function forgetting(weights: readonly number[], memory: Fsrs7Memory): (days: number) => number {
  const w = reader(weights);
  const slow = clampStability(memory.slow);
  const fast = clampStability(memory.fast);
  const harder = clamp(memory.difficulty, 1, 10) - 5;
  const recallFast = fastRecall(weights, fast);
  const decay = -clamp(w(24), 0.01, 0.95);
  const scale = ((w(26) ** (1 / decay) - 1) * Math.exp(harder * (w(32) - 0.3))) / slow;
  const fastWeight = w(27) * fast ** -w(29);
  const slowWeight = w(28) * slow ** w(30) * Math.exp(harder * (w(31) - 0.5));
  const share = fastWeight / (fastWeight + slowWeight);
  return (days) => (share * recallFast(days) + (1 - share) * (1 + scale * days) ** decay) * 0.99998 + 0.00001;
}

export function fsrs7Retrievability(weights: readonly number[], memory: Fsrs7Memory, elapsedDays: number): number {
  return forgetting(weights, memory)(Math.max(0, elapsedDays));
}

/** The value between two others from which `isPast` holds, found by halving their distance on a logarithmic scale. */
function halve(min: number, max: number, isPast: (value: number) => boolean): number {
  let low = Math.log(min);
  let high = Math.log(max);
  for (let i = 0; i < HALVINGS; i++) {
    const middle = (low + high) / 2;
    if (isPast(Math.exp(middle))) high = middle;
    else low = middle;
  }
  return Math.exp((low + high) / 2);
}

/** Days, not rounded, after which recall falls to `retention`. The sum of two curves has no inverse to write down. */
export function fsrs7Interval(weights: readonly number[], memory: Fsrs7Memory, retention: number): number {
  const recall = forgetting(weights, memory);
  return halve(MIN_DAYS, MAX_STABILITY, (days) => recall(days) <= retention);
}

function initialDifficulty(weights: readonly number[], rating: Fsrs7Rating): number {
  const w = reader(weights);
  return w(4) - Math.exp(w(5) * (rating - 1)) + 1;
}

function nextDifficulty(weights: readonly number[], difficulty: number, rating: Fsrs7Rating, recall: number): number {
  const w = reader(weights);
  // What was nearly forgotten anyway says less about how hard the card is.
  const change = -w(6) * (rating - 3) * (rating === 1 ? recall + 0.1 : 1);
  const damped = difficulty + ((10 - difficulty) * change) / 9;
  return clamp(0.01 * initialDifficulty(weights, 4) + 0.99 * damped, 1, 10);
}

/** One of the two memories after an answer. `block` is where its weights begin. */
function nextStability(
  weights: readonly number[],
  block: typeof SLOW | typeof FAST,
  stability: number,
  difficulty: number,
  recall: number,
  rating: Fsrs7Rating,
): number {
  const w = (index: number) => reader(weights)(block + index);
  const forgotten = Math.min(stability, w(3) * ((stability + 1) ** w(4) - 1) * Math.exp((1 - recall) * w(5)));
  if (rating === 1) return forgotten;
  const growth =
    Math.exp(w(0) - 1.5) *
    (11 - difficulty) *
    stability ** -w(1) *
    (Math.exp((1 - recall) * w(2)) - 1) *
    (rating === 2 ? w(6) : 1) *
    (rating === 4 ? w(7) : 1);
  return Math.max(forgotten, stability * (1 + growth));
}

/** The memory after a review. `memory` is null on the first one; `elapsedDays` is the time since the last, minutes
 * included. */
export function fsrs7Next(
  weights: readonly number[],
  memory: Fsrs7Memory | null,
  elapsedDays: number,
  rating: Fsrs7Rating,
): Fsrs7Memory {
  if (!memory) {
    const slow = clampStability(reader(weights)(rating - 1));
    return {
      slow,
      fast: clampStability(slow * FAST_SHARE),
      difficulty: clamp(initialDifficulty(weights, rating), 1, 10),
    };
  }
  const days = Math.max(0, elapsedDays);
  const difficulty = clamp(memory.difficulty, 1, 10);
  const before = { slow: clampStability(memory.slow), fast: clampStability(memory.fast) };
  const recall = fsrs7Retrievability(weights, memory, days);
  const recalledFast = fastRecall(weights, before.fast)(days);
  const slow = nextStability(weights, SLOW, before.slow, difficulty, recall, rating);
  const fast = nextStability(weights, FAST, before.fast, difficulty, recalledFast, rating);
  return {
    slow: clampStability(slow),
    fast: clampStability(rating === 1 ? Math.min(fast, slow * FAST_SHARE) : fast),
    difficulty: nextDifficulty(weights, difficulty, rating, recall),
  };
}

/** A memory for a card that comes without its reviews: the one that falls to `retention` after `intervalDays`. */
export function fsrs7FromInterval(
  weights: readonly number[],
  intervalDays: number,
  retention: number,
  difficulty = 5,
): Fsrs7Memory {
  const memoryOf = (slow: number): Fsrs7Memory => ({ slow, fast: clampStability(slow * FAST_SHARE), difficulty });
  const days = clampStability(intervalDays);
  return memoryOf(
    halve(MIN_STABILITY, MAX_STABILITY, (slow) => fsrs7Retrievability(weights, memoryOf(slow), days) >= retention),
  );
}
