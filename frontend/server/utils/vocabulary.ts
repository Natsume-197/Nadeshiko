// The JLPT vocabulary page (task 57): one level's words a page at a time.

export interface VocabularyWord {
  id: string;
  headword: string;
  reading: string | null;
  furigana: Array<{ text: string; ruby?: string }> | null;
  gloss: string | null;
  frequency: number | null;
}

export const VOCABULARY_LEVELS = ['n5', 'n4', 'n3', 'n2', 'n1'] as const;
export type VocabularyLevel = (typeof VOCABULARY_LEVELS)[number];

/** Words per page: N1 alone is about 3,000. */
export const VOCABULARY_PAGE_SIZE = 100;

/** A level named in a query string, or N5, the default. */
export function vocabularyLevel(value: unknown): VocabularyLevel {
  return (VOCABULARY_LEVELS as readonly unknown[]).includes(value) ? (value as VocabularyLevel) : 'n5';
}

/** A page number from a query string: a whole number from 1, else 1. */
export function vocabularyPage(value: unknown): number {
  const page = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : 1;
  return page >= 1 ? page : 1;
}

/** One page of a level's words, with the page clamped to the last one there is. */
export function vocabularyPageOf(
  words: VocabularyWord[],
  page: number,
): { page: number; pages: number; words: VocabularyWord[] } {
  const pages = Math.max(1, Math.ceil(words.length / VOCABULARY_PAGE_SIZE));
  const current = Math.min(page, pages);
  const start = (current - 1) * VOCABULARY_PAGE_SIZE;
  return { page: current, pages, words: words.slice(start, start + VOCABULARY_PAGE_SIZE) };
}
