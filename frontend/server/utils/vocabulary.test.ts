import { describe, expect, it } from 'vitest';
import { VOCABULARY_PAGE_SIZE, vocabularyLevel, vocabularyPage, vocabularyPageOf } from './vocabulary';

const words = (count: number) =>
  Array.from({ length: count }, (_, index) => ({
    id: `jmdict:${index}`,
    headword: `w${index}`,
    reading: null,
    furigana: null,
    gloss: null,
    frequency: index + 1,
  }));

describe('vocabularyLevel', () => {
  it('keeps a known level and falls back to N5', () => {
    expect(vocabularyLevel('n1')).toBe('n1');
    expect(vocabularyLevel('n6')).toBe('n5');
    expect(vocabularyLevel(undefined)).toBe('n5');
    expect(vocabularyLevel(['n2'])).toBe('n5');
  });
});

describe('vocabularyPage', () => {
  it('reads a whole page number from 1', () => {
    expect(vocabularyPage('3')).toBe(3);
    expect(vocabularyPage('0')).toBe(1);
    expect(vocabularyPage('-2')).toBe(1);
    expect(vocabularyPage('2.5')).toBe(1);
    expect(vocabularyPage(undefined)).toBe(1);
  });
});

describe('vocabularyPageOf', () => {
  it('cuts the list into pages', () => {
    const list = words(VOCABULARY_PAGE_SIZE * 2 + 5);

    const second = vocabularyPageOf(list, 2);
    expect(second.pages).toBe(3);
    expect(second.page).toBe(2);
    expect(second.words[0]?.id).toBe(`jmdict:${VOCABULARY_PAGE_SIZE}`);
    expect(second.words).toHaveLength(VOCABULARY_PAGE_SIZE);
    expect(vocabularyPageOf(list, 3).words).toHaveLength(5);
  });

  it('clamps a page past the end to the last one, and an empty list to one empty page', () => {
    expect(vocabularyPageOf(words(10), 9)).toMatchObject({ page: 1, pages: 1 });
    expect(vocabularyPageOf([], 1)).toEqual({ page: 1, pages: 1, words: [] });
  });
});
