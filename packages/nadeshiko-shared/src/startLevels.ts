/** What a reader says they know when they arrive, and what it marks in their vocabulary. */

export type StartLevel = 'n5' | 'n4' | 'n3' | 'n2';

export interface StartLevelKnowledge {
  id: StartLevel;
  name: string;
  /** The most common words they know, as in the vocabulary tool. */
  rank: number;
  /** The JLPT lists they are past. */
  lists: readonly string[];
  /** The words that both come to, to the nearest 50. */
  words: number;
}

export const START_LEVELS: readonly StartLevelKnowledge[] = [
  { id: 'n5', name: 'N5', rank: 800, lists: ['jlpt-n5'], words: 1_250 },
  { id: 'n4', name: 'N4', rank: 1_500, lists: ['jlpt-n5', 'jlpt-n4'], words: 2_250 },
  { id: 'n3', name: 'N3', rank: 3_500, lists: ['jlpt-n5', 'jlpt-n4', 'jlpt-n3'], words: 4_950 },
  { id: 'n2', name: 'N2+', rank: 6_000, lists: ['jlpt-n5', 'jlpt-n4', 'jlpt-n3', 'jlpt-n2'], words: 8_300 },
];

export const isStartLevel = (value: unknown): value is StartLevel => START_LEVELS.some(({ id }) => id === value);

/** All that they can answer: a level, or that they start from nothing. Nothing is a rank of 0, and no answer has none. */
export type StartAnswer = StartLevel | 'zero';

export const isStartAnswer = (value: unknown): value is StartAnswer => value === 'zero' || isStartLevel(value);

const JLPT_LISTS = ['jlpt-n5', 'jlpt-n4', 'jlpt-n3', 'jlpt-n2', 'jlpt-n1'];

/** What an answer marks as known, and the JLPT lists past it. The last level goes on to N1, so nothing is past that. */
export function knowledgeOf(answer: StartAnswer): { rank: number; lists: readonly string[]; past: readonly string[] } {
  const level = START_LEVELS.find(({ id }) => id === answer);
  if (!level) return { rank: 0, lists: [], past: JLPT_LISTS };
  const { rank, lists } = level;
  return { rank, lists, past: level === START_LEVELS.at(-1) ? [] : JLPT_LISTS.filter((list) => !lists.includes(list)) };
}
