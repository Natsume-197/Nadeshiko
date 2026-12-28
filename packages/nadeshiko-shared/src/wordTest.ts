/**
 * The word test of the welcome: from a few "I know it" and "I don't" to how many of the most common words somebody
 * knows. The browser uses it to choose the next word, the API to save the result. Same code, same answer.
 *
 * What somebody knows is one number: the rank around which they know half of the words. It starts at the level they
 * chose, and every answer moves it by how common that word is. Some of the words do not exist: whoever says they know
 * those is believed less in the others.
 */
import { START_LEVELS, type StartLevel } from './startLevels';

/** Words asked. */
export const WORD_TEST_LENGTH = 20;
/** Made-up words somebody can say they know before what they say of the others stops counting. */
const MAX_BLUFFS = 1;
/** What is left then, the words they say they do not know, weighs this much: alone it would leave them with nothing. */
const DOUBTED = 0.25;

export interface TestAnswer {
  /** How common the word is, 1 for the most. */
  rank: number;
  known: boolean;
  /** It does not exist. */
  madeUp?: boolean;
}

export interface TestEstimate {
  /** They know about this many of the most common words. */
  rank: number;
  /** How many of the words they know at each of `BAR_RANKS`, from 0 to 1. */
  bars: number[];
  /** Whether the words they say they know can be taken as known. */
  believed: boolean;
}

/** From the most common words to the rare ones. */
const BAR_RANKS = [250, 707, 1_414, 2_646, 4_583, 7_746];
/** The ranks weighed, as logarithms: from 20 to 45,000. */
const STEPS = Array.from({ length: 71 }, (_, i) => 3 + i * 0.11);
/** How far from the level they chose they may be, also as a logarithm. */
const SPREAD = 0.6;
/** Nobody knows every word, however common. */
const MOST_KNOWN = 0.97;
/** How fast words stop being known past that rank. */
const SLOPE = 1.6;

const knows = (rank: number, step: number) => MOST_KNOWN / (1 + Math.exp(SLOPE * (Math.log(rank) - step)));

export function estimateKnown(level: StartLevel, answers: readonly TestAnswer[]): TestEstimate {
  const madeUp = answers.filter((answer) => answer.madeUp);
  const bluffs = madeUp.filter(({ known }) => known).length;
  const believed = bluffs <= MAX_BLUFFS;
  // How often they say they know a word that they do not.
  const bluff = (bluffs + 0.1) / (madeUp.length + 2);
  const counted = answers.filter((answer) => !answer.madeUp && (believed || !answer.known));

  const start = Math.log(START_LEVELS.find(({ id }) => id === level)?.rank ?? 800);
  // Each answer lets them be a little further from the level they chose.
  const anywhere = 0.004 * Math.min(10, counted.length);
  let weights = STEPS.map((step) => Math.exp(-0.5 * ((step - start) / SPREAD) ** 2) + anywhere);
  for (const { rank, known } of counted) {
    weights = weights.map((weight, i) => {
      const says = bluff + (1 - bluff) * knows(rank, STEPS[i] ?? 0);
      return weight * (known ? says : 1 - says) ** (believed ? 1 : DOUBTED);
    });
  }
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  const mean = (of: (step: number) => number) =>
    STEPS.reduce((sum, step, i) => sum + of(step) * (weights[i] ?? 0), 0) / total;
  return {
    rank: Math.exp(mean((step) => step)),
    bars: BAR_RANKS.map((rank) => mean((step) => knows(rank, step))),
    believed,
  };
}

/** The JLPT lists that somebody of this rank is past: those of the level they chose, unless the test says that they know
 * far less, and those above it once they are there. */
export function listsKnown(level: StartLevel, rank: number): string[] {
  const chosen = START_LEVELS.findIndex(({ id }) => id === level);
  const reached = START_LEVELS.filter((one, i) => rank >= one.rank * (i <= chosen ? 0.6 : 1));
  return [...(reached.at(-1)?.lists ?? [])];
}

/** How many sentences of 100 have no word that is new to somebody who knows this many. Measured in the whole catalogue
 * with the words of each start level (2026-12-27). */
const FOLLOWED: ReadonlyArray<readonly [words: number, sentences: number]> = [
  [0, 0],
  [1_250, 34],
  [2_250, 47],
  [4_950, 66],
  [8_300, 78],
  [14_500, 88],
];

export function sentencesFollowed(words: number): number {
  const next = FOLLOWED.findIndex(([at]) => words <= at);
  const [highest = [0, 0]] = FOLLOWED.slice(-1);
  if (next === -1) return highest[1];
  const [toWords, to] = FOLLOWED[next] ?? highest;
  const [fromWords, from] = FOLLOWED[next - 1] ?? [0, 0];
  if (toWords === fromWords) return to;
  return Math.round(from + ((to - from) * (words - fromWords)) / (toWords - fromWords));
}
