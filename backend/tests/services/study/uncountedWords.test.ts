import { beforeEach, describe, expect, it } from 'vitest';
import {
  isGuess,
  sayingUncounted,
  tokensOfUncounted,
  type UncountedWord,
  uncountedWords,
} from '@app/services/study/uncountedWords';
import { setupTestSuite, TestDataSource } from '../../helpers/setup';
import { type SeedWord, seedWords, TABERU } from '../../helpers/studyFixtures';

setupTestSuite();

const HAI: SeedWord = { id: 1010080, kana: ['はい'], gloss: 'yes', pos: ['int'] };
const SAN: SeedWord = { id: 1579350, kanji: ['三', '３'], kana: ['さん'], gloss: 'three', pos: ['num'] };
const KONBANWA: SeedWord = { id: 1289480, kanji: ['今晩は'], kana: ['こんばんは'], pos: ['exp', 'int'] };
const OKAERI: SeedWord = {
  id: 1001740,
  kanji: ['お帰りなさい', '御帰りなさい'],
  kana: ['おかえりなさい'],
  pos: ['int'],
};

const token = (s: string, r: string, more: object = {}) => ({ s, r, b: 0, e: s.length, kind: 'word', ...more });

describe('the words that no sentence counts', () => {
  beforeEach(async () => {
    await seedWords([HAI, SAN, KONBANWA, OKAERI, TABERU]);
    await TestDataSource.query(`UPDATE dict.sense SET misc = '{uk}' WHERE word_id = $1`, [KONBANWA.id]);
    await TestDataSource.query(`UPDATE dict.form SET tags = '{sK}' WHERE text = '御帰りなさい'`);
  });

  it('are the numbers and what is said on its own', async () => {
    const found = await uncountedWords(
      TestDataSource,
      [HAI, SAN, KONBANWA, TABERU].map(({ id }) => id),
    );

    expect([...found.keys()].toSorted()).toEqual([HAI, SAN, KONBANWA].map(({ id }) => id).toSorted());
    expect(found.get(SAN.id)).toEqual({
      isNumber: true,
      isPhrase: false,
      forms: ['三', '3', 'さん'],
      meanings: ['three', '3'],
    });
    expect(found.get(HAI.id)).toMatchObject({ isNumber: false, isPhrase: false, forms: ['はい'] });
  });

  it('are looked for as they are written: 今晩は is tonight, more than a greeting', async () => {
    const found = await uncountedWords(TestDataSource, [KONBANWA.id, OKAERI.id]);

    expect(found.get(KONBANWA.id)?.forms).toEqual(['こんばんは']);
    expect(found.get(OKAERI.id)?.forms).toEqual(['お帰りなさい', 'おかえりなさい']);
  });
});

describe('the tokens that say it', () => {
  const yes: UncountedWord = { isNumber: false, isPhrase: false, forms: ['はい'], meanings: [] };
  const please: UncountedWord = { isNumber: false, isPhrase: true, forms: ['ください'], meanings: [] };
  const four: UncountedWord = { isNumber: true, isPhrase: false, forms: ['四', 'し', 'よん'], meanings: ['four', '4'] };

  it('are an interjection, or a phrase that the parser takes for a verb', () => {
    const intj = token('はい', 'ハイ', { pt: 'intj' });
    expect(tokensOfUncounted([token('はい', 'ハイ', { pt: 'noun' }), intj], yes, 'はい')).toEqual([1]);
    const verb = token('ください', 'クダサイ', { kind: 'inflected', pt: 'verb' });
    expect(tokensOfUncounted([verb], please, 'ください')).toEqual([0]);
  });

  it('are the number inside what it counts, read as the card says', () => {
    const said = (s: string, r: string, more: object = { kind: 'counter' }) =>
      tokensOfUncounted([token(s, r, more)], four, 'よん').length;
    expect(said('四回', 'ヨンカイ')).toBe(1);
    expect(said('四', 'ヨン', { posLabel: 'Numeric' })).toBe(1);
    expect(said('四人', 'ヨニン')).toBe(0);
    expect(said('四月', 'シガツ')).toBe(0);
    // A name.
    expect(said('四宮', 'ヨンミヤ', { posLabel: 'Proper noun' })).toBe(0);
  });

  it('are a guess when the parser left the number apart from what it counts', () => {
    const lone = { posLabel: 'Numeric' };
    const years = (pt: string) => [token('四', 'ヨン', lone), { ...token('年間', 'ネンカン', { pt }), b: 1, e: 3 }];
    expect(isGuess(years('suf'), four, [0])).toBe(true);
    expect(isGuess(years('prt'), four, [0])).toBe(false);
    expect(isGuess([token('四', 'ヨン', lone)], four, [0])).toBe(false);
    expect(isGuess([token('四歳', 'ヨンサイ', { kind: 'counter' })], four, [0])).toBe(false);
  });

  it('are searched for with the translation when it is a number: 千 is a name too', () => {
    expect(sayingUncounted(four)).toEqual([
      { match_phrase: { textJa: '四' } },
      {
        bool: {
          should: [{ match_phrase: { textEn: 'four' } }, { match_phrase: { textEn: '4' } }],
          minimum_should_match: 1,
        },
      },
    ]);
    const forms = ['いいえ', 'いえ'];
    expect(sayingUncounted({ ...yes, forms }, 'いいえ')).toEqual([{ terms: { wordSurfaces: ['いいえ'] } }]);
  });
});
