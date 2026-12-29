/**
 * FSRS-6, the memory model behind `/study`.
 *
 * Written out here because this package takes no runtime dependency: the browser shows the next date at once and works
 * offline, and the API decides, so both must run the same arithmetic. `fsrs6.test.ts` holds it to `ts-fsrs` and to
 * values taken from Anki itself.
 *
 * Formulas: https://github.com/open-spaced-repetition/awesome-fsrs/wiki/The-Algorithm#fsrs-6
 */

export type Fsrs6Rating = 1 | 2 | 3 | 4;

export interface Fsrs6Memory {
  /** Days until recall falls to 90%. */
  stability: number;
  /** 1 (easy) to 10 (hard). */
  difficulty: number;
}

export const FSRS6_DEFAULT_WEIGHTS: readonly number[] = [
  0.212, 1.2931, 2.3065, 8.2956, 6.4133, 0.8334, 3.0194, 0.001, 1.8722, 0.1666, 0.796, 1.4835, 0.0614, 0.2629, 1.6483,
  0.6014, 1.8729, 0.5425, 0.0912, 0.0658, 0.1542,
];

/** Lowest and highest value of each weight. An optimiser or an import outside them is refused. */
const WEIGHT_BOUNDS: ReadonlyArray<readonly [number, number]> = [
  [0.001, 100],
  [0.001, 100],
  [0.001, 100],
  [0.001, 100],
  [1, 10],
  [0.001, 4],
  [0.001, 4],
  [0.001, 0.75],
  [0, 4.5],
  [0, 0.8],
  [0.001, 3.5],
  [0.001, 5],
  [0.001, 0.25],
  [0.001, 0.9],
  [0, 4],
  [0, 1],
  [1, 6],
  [0, 2],
  [0, 2],
  [0, 0.8],
  [0.1, 0.8],
];

const MIN_STABILITY = 0.001;
const MAX_STABILITY = 36_500;

export const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const clampStability = (value: number) => clamp(value, MIN_STABILITY, MAX_STABILITY);

/** A usable set of 21 weights, or null. Accepts FSRS-5 sets (19), which Anki profiles from before FSRS-6 still hold. */
export function readFsrs6Weights(raw: unknown): number[] | null {
  if (!Array.isArray(raw) || (raw.length !== 21 && raw.length !== 19)) return null;
  const weights = raw.map(Number);
  if (weights.length === 19) weights.push(0, 0.5);
  // Anki keeps weights as 32-bit floats, so a bound comes back as 0.10000000149.
  const ok = weights.every((value, i) => {
    const [min, max] = WEIGHT_BOUNDS[i] ?? [0, 0];
    return Number.isFinite(value) && value >= min - 1e-6 && value <= max + 1e-6;
  });
  return ok ? weights : null;
}

/**
 * The weights of an Anki preset as Anki itself uses them: those of an older FSRS turned into FSRS-6, and each one inside
 * its bounds, which older optimisers did not have. Null when there are none.
 */
export function ankiFsrs6Weights(raw: unknown): number[] | null {
  if (!Array.isArray(raw)) return null;
  const weights = raw.map(Number);
  // FSRS-4.5
  if (weights.length === 17) {
    const [start = 0, slope = 0, change = 0] = weights.slice(4);
    weights.splice(4, 3, start + 2 * slope, Math.log(3 * slope + 1) / 3, change + 0.5);
    weights.push(0, 0);
  }
  if (weights.length === 19) weights.push(0, 0.5);
  if (weights.length !== 21 || !weights.every(Number.isFinite)) return null;
  return weights.map((value, i) => {
    const [min, max] = WEIGHT_BOUNDS[i] ?? [0, 0];
    return clamp(value, min, max);
  });
}

/** The weights by name of what they do, so no formula indexes a possibly missing entry. */
function weightAt(weights: readonly number[], index: number): number {
  return weights[index] ?? FSRS6_DEFAULT_WEIGHTS[index] ?? 0;
}

function decayOf(weights: readonly number[]): { decay: number; factor: number } {
  const decay = -weightAt(weights, 20);
  return { decay, factor: 0.9 ** (1 / decay) - 1 };
}

/** Chance (0 to 1) of recalling a card `elapsedDays` after its last review. */
export function fsrs6Retrievability(weights: readonly number[], stability: number, elapsedDays: number): number {
  const { decay, factor } = decayOf(weights);
  return (1 + (factor * Math.max(0, elapsedDays)) / clampStability(stability)) ** decay;
}

/** Days, not rounded, after which recall falls to `retention`. */
export function fsrs6Interval(weights: readonly number[], stability: number, retention: number): number {
  const { decay, factor } = decayOf(weights);
  return (stability / factor) * (retention ** (1 / decay) - 1);
}

function initialDifficulty(weights: readonly number[], rating: Fsrs6Rating): number {
  return weightAt(weights, 4) - Math.exp((rating - 1) * weightAt(weights, 5)) + 1;
}

function nextDifficulty(weights: readonly number[], difficulty: number, rating: Fsrs6Rating): number {
  const change = -weightAt(weights, 6) * (rating - 3);
  const damped = difficulty + (change * (10 - difficulty)) / 9;
  const pull = weightAt(weights, 7);
  return clamp(pull * initialDifficulty(weights, 4) + (1 - pull) * damped, 1, 10);
}

/**
 * The memory after a review. `memory` is null on the first one; `elapsedDays` counts study days since the last, 0 for
 * a second review on the same day.
 */
export function fsrs6Next(
  weights: readonly number[],
  memory: Fsrs6Memory | null,
  elapsedDays: number,
  rating: Fsrs6Rating,
): Fsrs6Memory {
  const w = (index: number) => weightAt(weights, index);
  if (!memory) {
    return {
      stability: clampStability(w(rating - 1)),
      difficulty: clamp(initialDifficulty(weights, rating), 1, 10),
    };
  }

  const difficulty = clamp(memory.difficulty, 1, 10);
  const stability = clampStability(memory.stability);
  const next = nextDifficulty(weights, difficulty, rating);

  if (elapsedDays <= 0) {
    const change = stability ** -w(19) * Math.exp(w(17) * (rating - 3 + w(18)));
    return { stability: clampStability(stability * (rating >= 2 ? Math.max(change, 1) : change)), difficulty: next };
  }

  const recall = fsrs6Retrievability(weights, stability, elapsedDays);
  if (rating === 1) {
    const forgotten = w(11) * difficulty ** -w(12) * ((stability + 1) ** w(13) - 1) * Math.exp((1 - recall) * w(14));
    const ceiling = stability / Math.exp(w(17) * w(18));
    return { stability: clampStability(Math.min(forgotten, ceiling)), difficulty: next };
  }
  const growth =
    Math.exp(w(8)) *
    (11 - difficulty) *
    stability ** -w(9) *
    (Math.exp((1 - recall) * w(10)) - 1) *
    (rating === 2 ? w(15) : 1) *
    (rating === 4 ? w(16) : 1);
  return { stability: clampStability(stability * (1 + growth)), difficulty: next };
}

/** A memory for a card that comes without its reviews, from its interval and how easy it was (Anki's SM-2 ease). */
export function fsrs6FromInterval(
  weights: readonly number[],
  intervalDays: number,
  ease: number,
  retention: number,
): Fsrs6Memory {
  const { decay, factor } = decayOf(weights);
  const stability = clampStability((Math.max(intervalDays, MIN_STABILITY) * factor) / (retention ** (1 / decay) - 1));
  const w = (index: number) => weightAt(weights, index);
  const growth = Math.exp(w(8)) * stability ** -w(9) * (Math.exp((1 - retention) * w(10)) - 1);
  return { stability, difficulty: clamp(11 - (ease - 1) / growth, 1, 10) };
}
