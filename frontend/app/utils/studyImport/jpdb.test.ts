import { expect, test } from 'vitest';
import { isJpdb, readJpdb } from './jpdb';

const at = (day: number) => Date.UTC(2026, 0, day) / 1000;
const word = (spelling: string, reviews: Array<[day: number, grade: string]>) => ({
  vid: 1_358_280,
  spelling,
  reading: 'たべる',
  reviews: reviews.map(([day, grade]) => ({ timestamp: at(day), grade, from_anki: false })),
});
const file = (words: unknown[], others: Record<string, unknown[]> = {}) => ({
  cards_vocabulary_jp_en: words,
  cards_vocabulary_en_jp: [],
  cards_kanji_keyword_char: [],
  cards_kanji_char_keyword: [],
  ...others,
});

test('tells its file from others', () => {
  expect(isJpdb(file([]))).toBe(true);
  expect(isJpdb({ cards: [] })).toBe(false);
});

test('gives each word with its number, its reading and its answers in order', () => {
  const { cards, settings, left } = readJpdb(
    file([
      word('食べる', [
        [3, 'okay'],
        [1, 'unknown'],
        [2, 'hard'],
      ]),
    ]),
  );
  expect(cards).toEqual([
    {
      word: '食べる',
      reading: 'たべる',
      wordId: 1_358_280,
      state: 'review',
      addedAt: at(1) * 1000,
      reviews: [
        [at(1) * 1000, 1, 0, 0],
        [at(2) * 1000, 2, 0, 0],
        [at(3) * 1000, 3, 0, 0],
      ],
    },
  ]);
  expect(settings).toBeNull();
  expect(left).toEqual({});
});

test.each([
  ['nothing', 1, 'learning'],
  ['something', 1, 'learning'],
  ['fail', 1, 'learning'],
  ['pass', 3, 'review'],
  ['easy', 4, 'review'],
  ['known', 4, 'review'],
  ['abandoned', 0, 'new'],
])('the grade %s is a %d and leaves the word %s', (grade, rating, state) => {
  const [card] = readJpdb(file([word('猫', [[5, grade]])])).cards;
  expect(card).toMatchObject({ state, reviews: [[at(5) * 1000, rating, 0, 0]] });
});

test('a word never answered is new, and one jpdb made up has no number of ours', () => {
  const [card] = readJpdb(file([{ ...word('猫', []), vid: 2_147_000_000 }])).cards;
  expect(card).toEqual({ word: '猫', reading: 'たべる', state: 'new' });
});

test('says what stays behind', () => {
  const kanji = (character: string) => ({ character, reviews: [] });
  const { left } = readJpdb(
    file(
      [
        word('猫', [
          [1, 'okay'],
          [2, 'a grade of tomorrow'],
        ]),
        { vid: 1, reviews: [] },
      ],
      {
        cards_vocabulary_en_jp: [word('猫', [])],
        cards_kanji_keyword_char: [kanji('猫'), kanji('犬')],
        cards_kanji_char_keyword: [kanji('猫')],
      },
    ),
  );
  expect(left).toEqual({ answers: 1, noWord: 1, reverse: 1, kanji: 2 });
});

test('a file with no words says so', () => {
  expect(() => readJpdb(file([]))).toThrow(expect.objectContaining({ problem: 'empty' }));
});
