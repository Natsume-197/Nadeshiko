import {
  fsrs6FromInterval,
  fsrs6Interval,
  fsrs6Next,
  fsrs6Retrievability,
  FSRS6_DEFAULT_WEIGHTS,
  readFsrs6Weights,
} from './fsrs6';
import {
  fsrs7FromInterval,
  fsrs7Interval,
  type Fsrs7Memory,
  fsrs7Next,
  fsrs7Retrievability,
  FSRS7_DEFAULT_WEIGHTS,
  readFsrs7Weights,
} from './fsrs7';

/**
 * The memory of a card, by the version of FSRS its reader uses. A set of weights belongs to one of them, and says which
 * by how many it has.
 */

export const FSRS_VERSIONS = [6, 7] as const;
export type FsrsVersion = (typeof FSRS_VERSIONS)[number];
export type Rating = 1 | 2 | 3 | 4;

export interface Memory {
  /** Days until recall falls to 90%, with either version. */
  stability: number;
  /** 1 (easy) to 10 (hard). */
  difficulty: number;
  /** The two memories that FSRS-7 keeps, in days. A card that FSRS-6 saw last has none. */
  traces?: { slow: number; fast: number };
}

export const versionOf = (weights: readonly number[]): FsrsVersion =>
  weights.length === FSRS7_DEFAULT_WEIGHTS.length ? 7 : 6;

/** The ones of an average memory. */
export const usualWeights = (version: FsrsVersion): readonly number[] =>
  version === 7 ? FSRS7_DEFAULT_WEIGHTS : FSRS6_DEFAULT_WEIGHTS;

/** A usable set of either version, or null. */
export const readWeights = (raw: unknown): number[] | null => readFsrs6Weights(raw) ?? readFsrs7Weights(raw);

/** Whether a second answer on the same day changes the memory. It does not with the weights of an older FSRS, nor with
 * those of a reader who had no such answers when they were worked out. */
export const learnsWithinDay = (weights: readonly number[]): boolean =>
  versionOf(weights) === 7 || ((weights[17] ?? 0) > 0 && (weights[18] ?? 0) > 0);

/** What `stability` is measured at. */
const RECALL = 0.9;
/** The least FSRS-6 takes: with FSRS-7 a failed card can be down to seconds. */
const MIN_STABILITY = 0.001;

/** The memory FSRS-7 goes on from. For a card that comes from FSRS-6, the one with the same days and difficulty. */
const inFsrs7 = (weights: readonly number[], { stability, difficulty, traces }: Memory): Fsrs7Memory =>
  traces ? { ...traces, difficulty } : fsrs7FromInterval(weights, stability, RECALL, difficulty);

function fromFsrs7(weights: readonly number[], memory: Fsrs7Memory): Memory {
  const { slow, fast, difficulty } = memory;
  const stability = Math.max(MIN_STABILITY, fsrs7Interval(weights, memory, RECALL));
  return { stability, difficulty, traces: { slow, fast } };
}

/** The memory after a review, null before the first one. `days` since the last: whole study days for FSRS-6, and with
 * their fraction for FSRS-7. */
export function nextMemory(weights: readonly number[], memory: Memory | null, days: number, rating: Rating): Memory {
  if (versionOf(weights) === 6) return { ...fsrs6Next(weights, memory, days, rating), traces: undefined };
  return fromFsrs7(weights, fsrs7Next(weights, memory && inFsrs7(weights, memory), days, rating));
}

/** Days, not rounded, from a review with this answer until recall falls to `retention`. */
export function intervalAfter(
  weights: readonly number[],
  memory: Memory | null,
  days: number,
  rating: Rating,
  retention: number,
): number {
  return versionOf(weights) === 6
    ? fsrs6Interval(weights, fsrs6Next(weights, memory, days, rating).stability, retention)
    : fsrs7Interval(weights, fsrs7Next(weights, memory && inFsrs7(weights, memory), days, rating), retention);
}

/** Chance (0 to 1) of recalling a card `days` after its last review. */
export function recallAfter(weights: readonly number[], memory: Memory, days: number): number {
  return versionOf(weights) === 6
    ? fsrs6Retrievability(weights, memory.stability, days)
    : fsrs7Retrievability(weights, inFsrs7(weights, memory), days);
}

/** Days, not rounded, after which recall falls to `retention`. */
export function daysUntil(weights: readonly number[], memory: Memory, retention: number): number {
  return versionOf(weights) === 6
    ? fsrs6Interval(weights, memory.stability, retention)
    : fsrs7Interval(weights, inFsrs7(weights, memory), retention);
}

/** A memory for a card that comes without its reviews, from its interval and how easy it was (Anki's SM-2 ease). */
export function memoryFromInterval(
  weights: readonly number[],
  intervalDays: number,
  ease: number,
  retention: number,
): Memory {
  return versionOf(weights) === 6
    ? fsrs6FromInterval(weights, intervalDays, ease, retention)
    : fromFsrs7(weights, fsrs7FromInterval(weights, intervalDays, retention));
}
