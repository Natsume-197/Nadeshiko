import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as AttributionLookup from '@app/services/search/segmentDocument/wordAttributionLookup';
import { SegmentDocument } from '@app/services/search/SegmentDocument';
import { Cache } from '@lib/cache';
import { setupSearchSuite } from '../../helpers/searchSetup';
import { isEsAvailable, seedSegmentsIntoEs } from '../../helpers/esFixtures';
import { dictLookup, dictWord, sentence } from '../../helpers/wordSearchFixtures';

const lookup = vi.hoisted(() => ({ current: undefined as unknown }));

vi.mock('@app/services/search/segmentDocument/wordAttributionLookup', async (importOriginal) => ({
  ...(await importOriginal<typeof AttributionLookup>()),
  loadWordAttributionLookup: async () => lookup.current,
  loadedWordAttributionLookup: () => lookup.current,
}));

lookup.current = dictLookup([
  dictWord(1, ['お神酒', '御神酒'], ['おみき'], ['n']),
  dictWord(2, ['瓶'], ['びん'], ['n']),
  dictWord(3, ['不憫'], ['ふびん'], ['adj-na', 'n']),
  dictWord(4, ['交通'], ['こうつう'], ['n']),
  dictWord(5, ['交通事故'], ['こうつうじこ'], ['n']),
  dictWord(6, [], ['むんず'], ['adv']),
  dictWord(7, [], ['ばきっと'], ['adv']),
  dictWord(8, [], ['きっと'], ['adv']),
  dictWord(9, ['如何に'], ['いかに'], ['adv']),
  dictWord(10, ['如何にも'], ['いかにも'], ['adv']),
  dictWord(11, [], ['どんなに'], ['adv']),
  dictWord(12, [], ['かもしれない'], ['exp']),
  dictWord(13, ['食べる'], ['たべる'], ['v1']),
]);

const particle = (s: string) => [s, { p: '助詞', kind: 'function' }] as [string, object];
const adverb = (s: string) => [s, { p: '副詞' }] as [string, object];

/** Sentences that readers reported, cut as the site's parser cuts them. */
const OMIKI = sentence(['お神酒', { r: 'オミキ' }], ['どう', { p: '副詞' }], ['?']);
const FUBIN = sentence(
  ['2人'],
  particle('が'),
  [' '],
  ['ふびん', { r: 'フビン' }],
  ['だ', { p: '助動詞', kind: 'function' }],
  particle('わ'),
);
const BIN = sentence(['瓶', { r: 'ビン' }], particle('を'), ['開ける', { p: '動詞' }]);
const TRAFFIC = sentence(['交通', { r: 'コウツウ' }], particle('の'), ['便'], particle('が'), [
  '悪い',
  { p: '形容詞' },
]);
const ACCIDENT = sentence(
  [
    '交通事故',
    {
      r: 'コウツウジコ',
      kind: 'compound',
      parts: [
        { s: '交通', b: 0, e: 2 },
        { s: '事故', b: 2, e: 4 },
      ],
    },
  ],
  particle('に'),
  ['遭う', { p: '動詞' }],
);
const MUNZU = sentence(adverb('むんず'), particle('と'), ['掴む', { p: '動詞' }]);
const KIKAN = sentence(['むん', { p: '感動詞' }], ['...'], ['聞かん', { d: '聞く', p: '動詞' }], particle('ず'));
const BAKITTO = sentence(adverb('ばきっと'), ['折れた', { d: '折れる', p: '動詞' }]);
const KITTO = sentence(['探せば', { d: '探す', p: '動詞' }], [' '], adverb('きっと'), ['見つかる', { p: '動詞' }]);
const IKANI = sentence(adverb('いかに'), ['愚か', { p: '形状詞' }], ['か', { p: '助詞', kind: 'function' }]);
const IKANIMO = sentence(adverb('いかにも'), ['秀才'], ['だ', { p: '助動詞', kind: 'function' }]);
const DONNANI = sentence(
  ['今'],
  particle('は'),
  ['どんな', { p: '形状詞' }],
  ['に', { p: '助動詞', kind: 'function' }],
  ['悲しくて', { d: '悲しい', p: '形容詞' }],
  particle('も'),
);
const MAYBE = sentence(['いない', { d: 'いる', p: '動詞' }], ['かもしれません', { p: '表現' }]);

const esAvailable = await isEsAvailable();

describe.skipIf(!esAvailable)('searching whole words (integration)', () => {
  setupSearchSuite();
  afterEach(() => Cache.invalidate(SegmentDocument.VARIETY_ROUNDS_CACHE));

  async function found(search: string, extra: object = {}) {
    const { segments } = await SegmentDocument.search({ query: { search, exactMatch: false, ...extra }, take: 25 });
    return segments.map((segment) => segment.textJa);
  }
  const texts = async (search: string, extra?: object) => (await found(search, extra)).map((text) => text.content);

  it('finds a word by any spelling, however the analyzer cuts the query, and marks it', async () => {
    await seedSegmentsIntoEs({}, [OMIKI, BIN]);

    for (const search of ['お神酒', '御神酒', 'おみき']) {
      const results = await found(search);
      expect(results.map((text) => text.content)).toEqual([OMIKI.contentJa]);
      expect(results[0]?.highlight).toMatch(/<em[^>]*>お神酒<\/em>/);
    }
    expect(await texts('お神酒', { matchMode: 'EXACT' })).toEqual([OMIKI.contentJa]);
  });

  it('does not find a word inside another one', async () => {
    await seedSegmentsIntoEs({}, [FUBIN, BIN]);

    expect(await texts('瓶')).toEqual([BIN.contentJa]);
  });

  it('does not take a word in kana apart', async () => {
    await seedSegmentsIntoEs({}, [MUNZU, KIKAN, BAKITTO, KITTO]);

    expect(await texts('むんず')).toEqual([MUNZU.contentJa]);
    expect(await texts('ばきっと')).toEqual([BAKITTO.contentJa]);
  });

  it('keeps exact search to the word itself, in quotes too', async () => {
    await seedSegmentsIntoEs({}, [TRAFFIC, ACCIDENT, IKANI, IKANIMO]);

    expect(await texts('"交通"')).toEqual([TRAFFIC.contentJa]);
    expect(await texts('交通', { matchMode: 'EXACT' })).toEqual([TRAFFIC.contentJa]);
    expect(await texts('いかに', { exactMatch: true })).toEqual([IKANI.contentJa]);
    expect(await texts('いかにも', { exactMatch: true })).toEqual([IKANIMO.contentJa]);
    // A plain search still finds the compound.
    expect((await texts('交通')).sort()).toEqual([TRAFFIC.contentJa, ACCIDENT.contentJa].sort());
  });

  it('combines quoted and plain words', async () => {
    await seedSegmentsIntoEs({}, [TRAFFIC, ACCIDENT]);

    expect(await texts('"交通" 便')).toEqual([TRAFFIC.contentJa]);
    expect(await texts('"交通" 事故')).toEqual([]);
  });

  it('finds a word the parser cut in two, and an expression in another form', async () => {
    await seedSegmentsIntoEs({}, [DONNANI, MAYBE]);

    expect(await texts('どんなに')).toEqual([DONNANI.contentJa]);
    expect(await texts('どんなに', { exactMatch: true })).toEqual([DONNANI.contentJa]);
    expect(await texts('かもしれない')).toEqual([MAYBE.contentJa]);
  });

  it('still finds conjugated forms of the word searched', async () => {
    const ate = sentence(
      ['昨日'],
      [
        '食べました',
        {
          d: '食べる',
          r: 'タベマシタ',
          p: '動詞',
          kind: 'inflected',
          inflection: { labels: ['past'], base: '食べる' },
        },
      ],
    );
    await seedSegmentsIntoEs({}, [ate, BIN]);

    for (const search of ['食べる', 'たべる', '食べた']) expect(await texts(search)).toEqual([ate.contentJa]);
    expect(await texts('食べる', { exactMatch: true })).toEqual([]);
  });
});
