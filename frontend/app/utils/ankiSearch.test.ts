import { describe, expect, test } from 'vitest';
import { type AnkiCardsChoice, ankiSearch, readAnkiSearch, studiedSearch } from './ankiSearch';

const choice = (over: Partial<AnkiCardsChoice> = {}): AnkiCardsChoice => ({
  decks: [],
  type: '',
  written: '',
  withoutNew: false,
  withoutSuspended: false,
  ...over,
});

describe('the search for the cards somebody picks', () => {
  test.each<[string, AnkiCardsChoice, string]>([
    ['one deck', choice({ decks: ['Mining'] }), 'deck:"Mining"'],
    ['several', choice({ decks: ['Mining', 'Core 2k::1'] }), '(deck:"Mining" OR deck:"Core 2k::1")'],
    ['a note type', choice({ type: 'Lapis' }), 'note:"Lapis"'],
    [
      'a note type in several decks',
      choice({ decks: ['A', 'B'], type: 'Lapis' }),
      '(deck:"A" OR deck:"B") note:"Lapis"',
    ],
    ['nothing, which is everything', choice(), 'deck:*'],
    ['everything but the new ones', choice({ withoutNew: true }), 'deck:* -is:new'],
    [
      'a deck without the new ones nor the suspended',
      choice({ decks: ['日本語'], withoutNew: true, withoutSuspended: true }),
      'deck:"日本語" -is:new -is:suspended',
    ],
    ['one of their own', choice({ written: 'tag:leech or (deck:A -note:B)' }), 'tag:leech or (deck:A -note:B)'],
    [
      'names with what a search reads as something else',
      choice({ decks: ['N5_*\\'], type: 'My "type"' }),
      String.raw`deck:"N5\_\*\\" note:"My \"type\""`,
    ],
  ])('%s: written, and read back', (_, picked, search) => {
    expect(ankiSearch(picked)).toBe(search);
    expect(readAnkiSearch(search)).toEqual(picked);
  });

  test('a search of their own goes before the decks, and says each filter once', () => {
    const written = 'deck:Mining -is:new prop:ivl>3';
    expect(ankiSearch(choice({ decks: ['Other'], written, withoutNew: true, withoutSuspended: true }))).toBe(
      `${written} -is:suspended`,
    );
  });

  test('the ones saved before had no signs before the odd letters, and repeated the filters', () => {
    expect(readAnkiSearch('deck:"my_deck" -is:new -is:suspended -is:new -is:suspended')).toEqual(
      choice({ decks: ['my_deck'], withoutNew: true, withoutSuspended: true }),
    );
  });

  test.each(['deck:Mining', 'deck:"A" OR deck:"B"', '(deck:"A")', 'deck:"A" tag:x', 'note:"A" deck:"B"', '"loose'])(
    'what it could not have written stays as it is: %s',
    (search) => {
      expect(readAnkiSearch(search)).toEqual(choice({ written: search }));
      expect(ankiSearch(readAnkiSearch(search))).toBe(search);
    },
  );
});

describe('the search for the words studied of what they chose', () => {
  const deck = (name: string, ...kinds: string[]) => ({
    id: name,
    name,
    kinds: kinds.map((kind) => ({ kind, notes: 10, fresh: 2, cards: 10, freshCards: 2 })),
  });
  const overview = {
    decks: [
      deck('Core', 'Lapis'),
      deck('Core::Frases', 'Frases'),
      deck('Core::Frases::Anime', 'Lapis'),
      deck('Core::Kanji', 'Kanji'),
      deck('Otro', 'Lapis'),
    ],
    kinds: ['Lapis', 'Frases', 'Kanji'].map((name) => ({
      id: name,
      name,
      fields: [],
      guess: null,
      texts: [],
      meaning: null,
    })),
    noHistory: false,
    noMedia: false,
  };
  const search = (decks: string[], ...kinds: string[]) =>
    studiedSearch(overview, {
      decks,
      fields: Object.fromEntries(kinds.map((kind) => [kind, 'Word'])),
      meanings: {},
      fresh: false,
    });

  test('leaves out the decks inside one that were not chosen', () => {
    expect(search(['Core'], 'Lapis')).toBe(
      'deck:"Core" -is:new -is:suspended -deck:"Core::Frases" -deck:"Core::Frases::Anime" -deck:"Core::Kanji"',
    );
  });
  test('but not the one that has another that was', () => {
    expect(search(['Core', 'Core::Frases::Anime'], 'Lapis')).toBe(
      '(deck:"Core" OR deck:"Core::Frases::Anime") -is:new -is:suspended -deck:"Core::Kanji"',
    );
  });
  test('and leaves out the types without a word', () => {
    expect(search(['Core::Kanji', 'Otro'], 'Lapis')).toBe(
      '(deck:"Core::Kanji" OR deck:"Otro") -is:new -is:suspended -note:"Kanji"',
    );
  });
});
