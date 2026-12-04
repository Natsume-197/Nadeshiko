import { describe, expect, test } from 'vitest';
import type { Candidate } from '~~/server/utils/dictionary/types';
import { matchedGloss } from '~~/server/utils/dictionary/matchedGloss';

/** A word with English senses, each a list of meanings (trimmed from JMdict, EDRDG, CC BY-SA 4.0). */
const word = (...senses: string[][]): Candidate =>
  ({
    entries: [{ senses: senses.map((meanings) => ({ definitions: meanings.map((text) => ({ lang: 'en', text })) })) }],
  }) as unknown as Candidate;

describe('matchedGloss', () => {
  test("the matched sense's other meanings, without the search", () => {
    expect(matchedGloss(word(['to eat', 'to drink', 'to smoke', 'to take']), 'eat')).toBe('drink, smoke');
    expect(matchedGloss(word(['to receive'], ['to eat', 'to drink']), 'eat')).toBe('drink');
  });

  test('nothing when the sense says only the search', () => {
    expect(matchedGloss(word(['to eat']), 'eat')).toBe('');
  });

  test('a meaning that is the search with a note or an article counts as the search', () => {
    expect(matchedGloss(word(['dog (Canis (lupus) familiaris)', 'canine']), 'dog')).toBe('canine');
    expect(matchedGloss(word(['a swim']), 'swim')).toBe('');
    expect(matchedGloss(word(['the world', 'society']), 'world')).toBe('society');
  });

  test('unless the note is all that sets the word apart', () => {
    expect(matchedGloss(word(['the Dog (eleventh sign of the Chinese zodiac)']), 'dog')).toBe(
      'the Dog (eleventh sign of the Chinese zodiac)',
    );
  });

  test('a longer meaning that only contains the search stays: it says something else', () => {
    expect(matchedGloss(word(['to taste', 'to eat', 'to drink']), 'eat')).toBe('taste, drink');
    expect(matchedGloss(word(['to ingest', 'to enter the mouth']), 'enter')).toBe('ingest, enter the mouth');
    // 食む: its note is dropped with the meaning; "feed on" still tells it apart.
    expect(matchedGloss(word(['to eat (fodder, grass, etc.)', 'to feed on']), 'eat')).toBe('feed on');
  });

  test('null when no sense says the search, so the chip shows the first meaning', () => {
    expect(matchedGloss(word(['cat (esp. the domestic cat)']), 'cats')).toBeNull();
  });
});
