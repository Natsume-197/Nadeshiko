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
