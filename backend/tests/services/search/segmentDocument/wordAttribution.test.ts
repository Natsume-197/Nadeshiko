import { describe, expect, it } from 'vitest';
import type { SlimToken } from '@app/models/Segment';
import { scoreWord, type IdentifyQuery, type StoredWord } from '@app/services/dictionary/identify';
import {
  attributeToken,
  buildCompactWordAttributionLookup,
  buildWordAttributionLookup,
  computeComprehension,
  extractSegmentWordIds,
  isCountableToken,
  scoreAttributionWord,
  toAttributionWord,
} from '@app/services/search/segmentDocument/wordAttribution';

function makeWord(
  id: number,
  kanji: string | null,
  kana: string,
  pos: string[],
  opts: { common?: boolean; misc?: string[]; perMillion?: number } = {},
): StoredWord {
  const forms = [
    ...(kanji
      ? [
          {
            idx: 0,
            text: kanji,
            kana: false,
            common: opts.common ?? true,
            tags: [],
            applies_to_kanji: [],
            active: true,
          },
        ]
      : []),
    {
      idx: kanji ? 1 : 0,
      text: kana,
      kana: true,
      common: opts.common ?? true,
      tags: [],
      applies_to_kanji: ['*'],
      active: true,
    },
  ];
  return {
    id,
    source: 'jmdict',
    common: opts.common ?? true,
    active: true,
    jlpt: null,
    frequency: opts.perMillion ? { rank: 100, perMillion: opts.perMillion } : null,
    forms,
    senses: [
      {
        idx: 0,
        lang: 'eng',
        pos,
        misc: opts.misc ?? [],
        field: [],
        dialect: [],
        info: [],
        applies_to_kanji: [],
        applies_to_kana: [],
        glosses: [],
      },
    ],
  };
}

function tok(overrides: Partial<SlimToken> & { s: string; d: string; p: string }): SlimToken {
  return {
    r: '',
    b: 0,
    e: overrides.s.length,
    ...overrides,
  };
}

describe('wordAttribution', () => {
  const words: StoredWord[] = [
    makeWord(1358280, '食べる', 'たべる', ['v1', 'vt'], { perMillion: 300 }),
    makeWord(1529560, '矛盾', 'むじゅん', ['n', 'vs'], { perMillion: 25 }),
    makeWord(1196010, '開く', 'ひらく', ['v5k', 'vi', 'vt'], { perMillion: 120 }),
    makeWord(1196020, '開く', 'あく', ['v5k', 'vi'], { perMillion: 180 }),
    makeWord(5000001, '東京', 'とうきょう', ['n'], { misc: ['place'] }),
  ];

  const lookupRows = [
    { key: '食べる', word_id: 1358280 },
    { key: 'たべる', word_id: 1358280 },
    { key: '矛盾', word_id: 1529560 },
    { key: 'むじゅん', word_id: 1529560 },
    { key: '開く', word_id: 1196010 },
    { key: 'ひらく', word_id: 1196010 },
    { key: '開く', word_id: 1196020 },
    { key: 'あく', word_id: 1196020 },
    { key: '東京', word_id: 5000001 },
  ];

  const lookup = buildWordAttributionLookup(words, lookupRows);

  it('excludes particles, auxiliaries, symbols, prefixes, suffixes, numbers, Latin-only and proper nouns', () => {
    expect(isCountableToken(tok({ s: 'は', d: 'は', p: '助詞', kind: 'function', pt: 'prt' }))).toBe(false);
    expect(isCountableToken(tok({ s: 'た', d: 'た', p: '助動詞', kind: 'function', pt: 'aux' }))).toBe(false);
    expect(isCountableToken(tok({ s: '。', d: '。', p: '補助記号', kind: 'symbol' }))).toBe(false);
    expect(isCountableToken(tok({ s: 'お', d: 'お', p: '接頭辞', pt: 'pref', posLabel: 'Prefix' }))).toBe(false);
    expect(isCountableToken(tok({ s: 'ちゃん', d: 'ちゃん', p: '接尾辞', pt: 'suf', posLabel: 'Suffix' }))).toBe(false);
    expect(isCountableToken(tok({ s: '3', d: '3', p: '名詞', posLabel: 'Numeric' }))).toBe(false);
    expect(isCountableToken(tok({ s: 'OK', d: 'OK', p: '名詞' }))).toBe(false);
    expect(isCountableToken(tok({ s: '海砂', d: '海砂', p: '名詞', pt: 'noun', posLabel: 'Proper noun' }))).toBe(false);
    expect(isCountableToken(tok({ s: '食べた', d: '食べる', p: '動詞', kind: 'inflected', pt: 'verb' }))).toBe(true);
  });

  it('attributes conjugated forms to their lemma and disambiguates homographs by reading', () => {
    expect(attributeToken(tok({ s: '食べました', d: '食べる', r: 'タベマシタ', p: '動詞', pt: 'verb' }), lookup)).toBe(
      1358280,
    );
    expect(attributeToken(tok({ s: '開いた', d: '開く', r: 'ヒライタ', p: '動詞', pt: 'verb' }), lookup)).toBe(1196010);
    expect(attributeToken(tok({ s: '開いた', d: '開く', r: 'アイタ', p: '動詞', pt: 'verb' }), lookup)).toBe(1196020);
  });

  it('excludes JMdict name-only entries even if not tagged Proper noun by the parser', () => {
    expect(attributeToken(tok({ s: '東京', d: '東京', r: 'トウキョウ', p: '名詞', pt: 'noun' }), lookup)).toBeNull();
  });

  it('deduplicates repeated words and sorts wordIds deterministically', () => {
    const ids = extractSegmentWordIds(
      [
        tok({ s: '矛盾', d: '矛盾', r: 'ムジュン', p: '名詞', pt: 'noun' }),
        tok({ s: 'を', d: 'を', r: 'ヲ', p: '助詞', kind: 'function', pt: 'prt' }),
        tok({ s: '食べた', d: '食べる', r: 'タベタ', p: '動詞', pt: 'verb' }),
        tok({ s: '食べない', d: '食べる', r: 'タベナイ', p: '動詞', pt: 'verb' }),
      ],
      lookup,
    );
    expect(ids).toEqual([1358280, 1529560]);
  });

  it('computes i+N comprehension consistently with ignored words and unrated sentences', () => {
    const known = new Set([1358280]);
    const ignored = new Set([1196010]);

    expect(computeComprehension([1358280, 1529560, 1196010], known, ignored)).toEqual({
      unknownCount: 1,
      unknownWordIds: [1529560],
      knownCount: 1,
      totalCount: 2,
    });

    // All words ignored -> not rated (null), never i+0
    expect(computeComprehension([1196010], known, ignored)).toBeNull();
    // Empty or missing wordIds -> not rated (null)
    expect(computeComprehension([], known, ignored)).toBeNull();
    expect(computeComprehension(undefined, known, ignored)).toBeNull();
  });

  it('scores compact AttributionWord identically to identify.scoreWord across all branches', () => {
    const corpus: StoredWord[] = [
      // Usually kana kanji word with JLPT + frequency
      {
        id: 2001,
        source: 'jmdict',
        common: true,
        active: true,
        jlpt: 5,
        frequency: { rank: 10, perMillion: 450 },
        forms: [
          { idx: 0, text: '事', kana: false, common: true, tags: [], applies_to_kanji: [], active: true },
          { idx: 1, text: 'こと', kana: true, common: true, tags: [], applies_to_kanji: ['*'], active: true },
        ],
        senses: [
          {
            idx: 0,
            lang: 'eng',
            pos: ['n'],
            misc: ['uk'],
            field: [],
            dialect: [],
            info: [],
            applies_to_kanji: [],
            applies_to_kana: [],
            glosses: [],
          },
        ],
      },
      // Non-uk kanji word with uncommon kana + search-only and rare variants + inactive form
      {
        id: 2002,
        source: 'jmdict',
        common: false,
        active: true,
        jlpt: null,
        frequency: null,
        forms: [
          { idx: 0, text: '嘘', kana: false, common: false, tags: ['rK'], applies_to_kanji: [], active: true },
          { idx: 1, text: 'うそ', kana: true, common: false, tags: [], applies_to_kanji: ['*'], active: true },
          { idx: 2, text: 'ウソ', kana: true, common: false, tags: ['sK'], applies_to_kanji: ['*'], active: false },
        ],
        senses: [
          {
            idx: 0,
            lang: 'eng',
            pos: ['n', 'adj-na'],
            misc: [],
            field: [],
            dialect: [],
            info: [],
            applies_to_kanji: [],
            applies_to_kana: [],
            glosses: [],
          },
        ],
      },
      // Mixed senses: first sense is place name, second is regular noun -> NOT a name-only entry
      {
        id: 2003,
        source: 'jmdict',
        common: true,
        active: true,
        jlpt: 3,
        frequency: { rank: 500, perMillion: 12.5 },
        forms: [
          { idx: 0, text: '日本', kana: false, common: true, tags: [], applies_to_kanji: [], active: true },
          { idx: 1, text: 'にほん', kana: true, common: true, tags: [], applies_to_kanji: ['*'], active: true },
        ],
        senses: [
          {
            idx: 0,
            lang: 'eng',
            pos: ['n'],
            misc: ['place'],
            field: [],
            dialect: [],
            info: [],
            applies_to_kanji: [],
            applies_to_kana: [],
            glosses: [],
          },
          {
            idx: 1,
            lang: 'eng',
            pos: ['n'],
            misc: [],
            field: [],
            dialect: [],
            info: [],
            applies_to_kanji: [],
            applies_to_kana: [],
            glosses: [],
          },
        ],
      },
      // All-name entry (should get -50) + inactive word (-30)
      {
        id: 2004,
        source: 'jmdict',
        common: false,
        active: false,
        jlpt: null,
        frequency: { rank: 1000, perMillion: 0 },
        forms: [
          { idx: 0, text: '東京', kana: false, common: false, tags: [], applies_to_kanji: [], active: true },
          { idx: 1, text: 'とうきょう', kana: true, common: false, tags: [], applies_to_kanji: ['*'], active: true },
        ],
        senses: [
          {
            idx: 0,
            lang: 'eng',
            pos: ['n'],
            misc: ['place'],
            field: [],
            dialect: [],
            info: [],
            applies_to_kanji: [],
            applies_to_kana: [],
            glosses: [],
          },
        ],
      },
      // Verb with kanji stem reading + vt/vi edge case
      makeWord(2005, '開く', 'ひらく', ['v5k', 'vt', 'vi'], { perMillion: 120 }),
    ];

    const queries: IdentifyQuery[] = [
      { lemma: 'こと', surface: 'こと', pos: 'noun', locale: 'en' },
      { lemma: '事', surface: '事', reading: 'コト', pos: 'noun', locale: 'en' },
      { lemma: 'うそ', surface: 'うそ', pos: 'noun', locale: 'en' },
      { lemma: 'ウソ', surface: 'ウソ', pos: 'adj', locale: 'en' },
      { lemma: '嘘', surface: '嘘', reading: 'ウソ', pos: 'verb', locale: 'en' },
      { lemma: '日本', surface: '日本', reading: 'ニホン', pos: 'noun', locale: 'en' },
      { lemma: '東京', surface: '東京', reading: 'トウキョウ', pos: 'noun', locale: 'en' },
      { lemma: '開く', surface: '開いた', reading: 'ヒライタ', pos: 'verb', locale: 'en' },
      { lemma: '開く', surface: '開いた', reading: 'アイタ', pos: 'verb', locale: 'en' },
    ];

    for (const w of corpus) {
      const compact = toAttributionWord(w);
      for (const q of queries) {
        expect(scoreAttributionWord(compact, q)).toBeCloseTo(scoreWord(w, q), 12);
      }
    }

    // Verify SQL-row compact builder produces the exact same AttributionWord as buildWordAttributionLookup
    const firstWord = corpus[0];
    expect(firstWord).toBeDefined();
    if (!firstWord) return;
    const fromRows = buildCompactWordAttributionLookup(
      [{ id: 2001, common: true, jlpt: 5, per_million: 450 }],
      [
        { word_id: 2001, text: '事', kana: false, common: true, tags: [], active: true },
        { word_id: 2001, text: 'こと', kana: true, common: true, tags: [], active: true },
      ],
      [{ word_id: 2001, pos: ['n'], misc: ['uk'] }],
      [
        { key: '事', word_id: 2001 },
        { key: 'こと', word_id: 2001 },
      ],
    );
    const fromStored = buildWordAttributionLookup(
      [firstWord],
      [
        { key: '事', word_id: 2001 },
        { key: 'こと', word_id: 2001 },
      ],
    );
    expect(fromRows.words.get(2001)).toEqual(fromStored.words.get(2001));
    expect(fromRows.lookup.get('こと')).toBe(2001);
  });
});
