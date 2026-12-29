import { describe, expect, it } from 'vitest';
import {
  extractWordForms,
  extractWordPieces,
  extractWordSurfaces,
  plainQueryWords,
  splitQuotedJapanese,
  wordMatcher,
} from '@app/services/search/segmentDocument/wordForms';
import { wordSearchFrom } from '@app/services/search/segmentDocument/wordSearch';
import { dictLookup, dictWord, sentence } from '../../../helpers/wordSearchFixtures';

const lookup = dictLookup([
  dictWord(1, ['お神酒', '御神酒'], ['おみき'], ['n']),
  dictWord(2, ['瓶'], ['びん', 'かめ'], ['n']),
  dictWord(3, ['今日'], ['きょう', 'こんにち'], ['n']),
  dictWord(4, ['友'], ['とも'], ['n']),
  dictWord(5, [], ['どんなに'], ['adv']),
  dictWord(6, ['私'], ['わたし'], ['pn'], 5000),
  dictWord(7, ['私'], ['わて'], ['pn'], 1),
  dictWord(8, [], ['かもしれない'], ['exp']),
  dictWord(9, ['様です'], ['ようです'], ['v5r', 'aux']),
  dictWord(10, [], ['しょうがない'], ['exp', 'adj-i']),
]);

describe('extractWordForms', () => {
  it('gives a word its reading here and the spellings with the same kanji', () => {
    const { tokens } = sentence(['お神酒', { r: 'オミキ' }], ['?'], ['今日', { r: 'キョウ' }]);

    const forms = extractWordForms(tokens, lookup);

    expect(forms?.[0]).toEqual(expect.arrayContaining(['お神酒', '御神酒', 'おみき']));
    expect(forms?.[1]).toEqual([]);
    expect(forms?.[2]).toContain('きょう');
    expect(forms?.[2]).not.toContain('こんにち');
  });

  it('gives a word in kana its main kanji', () => {
    expect(extractWordForms(sentence(['びん', { r: 'ビン' }]).tokens, lookup)?.[0]).toContain('瓶');
  });

  it('joins neighbouring tokens into a dictionary word, but not into a short one', () => {
    const joined = sentence(['どんな'], ['に', { p: '助動詞', kind: 'function' }]);
    const chance = sentence(['と', { p: '助詞', kind: 'function' }], ['も', { p: '助詞', kind: 'function' }]);
    const apart = sentence(['どんな'], [' '], ['に', { p: '助詞', kind: 'function' }]);

    expect(extractWordForms(joined.tokens, lookup)?.[0]).toContain('どんなに');
    expect(extractWordForms(chance.tokens, lookup)?.[0]).not.toContain('とも');
    expect(extractWordForms(apart.tokens, lookup)?.[0]).not.toContain('どんなに');
  });

  it('has nothing for a sentence that was not parsed', () => {
    expect(extractWordForms(null, lookup)).toBeUndefined();
    expect(extractWordSurfaces([], lookup)).toBeUndefined();
  });
});

describe('extractWordSurfaces', () => {
  it('keeps the word before an ending and leaves set phrases out', () => {
    const { tokens } = sentence(
      ['ダメな', { d: 'ダメ', p: '形状詞' }],
      ['意味がわからない', { p: '連語', kind: 'expression' }],
    );

    expect(extractWordSurfaces(tokens, lookup)).toEqual(['ダメな', 'ダメ']);
  });
});

describe('extractWordPieces', () => {
  const words = dictLookup(
    ['交通', '事故', '交通事故', '人', '約束', '本', 'いかに', 'いかにも', 'びん', '音楽'].map((text, i) =>
      dictWord(i + 1, /[一-龯]/u.test(text) ? [text] : [], [/[一-龯]/u.test(text) ? `よみ${i}` : text], ['n']),
    ),
  );
  const piecesOf = (word: string) => extractWordPieces(sentence([word]).tokens, words) ?? [];

  it('has the words inside a longer one in kana', () => {
    expect(piecesOf('いかにも')).toContain('いかに');
    expect(piecesOf('ふびん')).toContain('びん');
    expect(piecesOf('いかに')).not.toContain('いかに');
  });

  it('has a word in kanji only where the longer one goes on in kanji, katakana or digits', () => {
    expect(piecesOf('交通事故')).toEqual(expect.arrayContaining(['交通', '事故']));
    expect(piecesOf('交通ルール')).toContain('交通');
    expect(piecesOf('1本')).toContain('本');
    expect(piecesOf('この人')).not.toContain('人');
    expect(piecesOf('お約束')).not.toContain('約束');
  });

  it('skips pieces that are no word, and set phrases', () => {
    expect(piecesOf('国土交通省')).toEqual(['交通']);
    expect(extractWordPieces(sentence(['交通事故だ', { kind: 'expression' }]).tokens, words)).toBeUndefined();
  });
});

describe('query words', () => {
  it('reads plain Japanese words and leaves syntax and other scripts to the query parser', () => {
    expect(plainQueryWords('猫 魔法')).toEqual(['猫', '魔法']);
    for (const query of ['猫 OR 犬', '猫*', '(猫)', 'neko', '猫 cat', '-猫'])
      expect(plainQueryWords(query)).toEqual([]);
  });

  it('separates quoted Japanese from the rest', () => {
    expect(splitQuotedJapanese('"交通" 事故')).toEqual({ exact: ['交通'], rest: '事故' });
    expect(splitQuotedJapanese('交通')).toBeNull();
    expect(splitQuotedJapanese('"traffic"')).toBeNull();
    expect(splitQuotedJapanese('"交通" OR 事故')).toBeNull();
  });
});

describe('wordMatcher', () => {
  const marked = (search: string, exact: boolean, source: ReturnType<typeof sentence>) =>
    (
      wordMatcher(search, exact)?.({ tokens: source.tokens, wordForms: extractWordForms(source.tokens, lookup) }) ?? []
    ).map(({ b, e }) => source.contentJa.slice(b, e));

  it('marks another spelling, a joined word and only the stem of an inflected one', () => {
    expect(marked('おみき', false, sentence(['お神酒', { r: 'オミキ' }], ['?']))).toEqual(['お神酒']);
    expect(marked('どんなに', false, sentence(['どんな'], ['に', { p: '助動詞' }]))).toEqual(['どんなに']);
    const inflected = sentence([
      '食べた',
      {
        d: '食べる',
        p: '動詞',
        kind: 'inflected',
        inflection: { labels: ['past'], base: '食べる' },
        parts: [
          { s: '食べ', b: 0, e: 2 },
          { s: 'た', b: 2, e: 3 },
        ],
      },
    ]);
    expect(marked('食べる', false, inflected)).toEqual(['食べ']);
  });

  it('marks an exact word only as written', () => {
    const source = sentence(['お神酒', { r: 'オミキ' }]);
    expect(marked('おみき', true, source)).toEqual([]);
    expect(marked('お神酒', true, source)).toEqual(['お神酒']);
    expect(marked('"お神酒"', false, source)).toEqual(['お神酒']);
  });
});

describe('wordSearchFrom', () => {
  const search = wordSearchFrom(lookup);

  it('tells words from expressions', () => {
    expect(search.typeOf('お神酒')).toBe('word');
    expect(search.typeOf('かもしれない')).toBe('expression');
    expect(search.typeOf('食べて')).toBeUndefined();
  });

  it('knows which expressions conjugate', () => {
    expect(search.conjugates('かもしれない')).toBe(true);
    expect(search.conjugates('しょうがない')).toBe(true);
    expect(search.conjugates('ようです')).toBe(false);
  });

  it('gives a word in kana its kanji, unless that is another reading of a common spelling', () => {
    expect(search.kanjiFor('びん')).toEqual(['瓶']);
    expect(search.kanjiFor('わたし')).toEqual(['私']);
    expect(search.kanjiFor('わて')).toEqual([]);
    expect(search.kanjiFor('かめ')).toEqual([]);
  });
});
