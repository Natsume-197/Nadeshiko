import { describe, expect, test } from 'vitest';
import { isLikelyTallEntry } from './wordEntryHeight';

const sense = (extra = {}) => ({ partsOfSpeech: [], tags: [], glosses: [{ text: 'cat' }], notes: [], ...extra });
const full = sense({ partsOfSpeech: ['noun'], examples: ['例'] });
const entry = (senses: ReturnType<typeof sense>[], extra = {}) => ({
  groups: [{ senses, canExpand: false }],
  hasReference: true,
  kanjiCount: 2,
  ...extra,
});

describe('isLikelyTallEntry', () => {
  test('one definition with its example, forms and up to four kanji fits', () => {
    expect(isLikelyTallEntry(entry([full]))).toBe(false);
    expect(isLikelyTallEntry(entry([full], { kanjiCount: 4 }))).toBe(false);
  });

  test('several definitions with examples do not', () => {
    expect(isLikelyTallEntry(entry([full, full, full]))).toBe(true);
  });

  test('neither does a word with more kanji than the side column holds', () => {
    expect(isLikelyTallEntry(entry([full], { kanjiCount: 5 }))).toBe(true);
  });

  test('counts the lines a long definition wraps onto', () => {
    expect(isLikelyTallEntry(entry([sense({ glosses: [{ text: 'a'.repeat(1200) }] })]))).toBe(true);
  });
});
