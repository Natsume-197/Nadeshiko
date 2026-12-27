import { FSRS6_DEFAULT_WEIGHTS } from '@brigadasos/nadeshiko-shared/fsrs6';
import { FSRS7_DEFAULT_WEIGHTS } from '@brigadasos/nadeshiko-shared/fsrs7';
import { describe, expect, test } from 'vitest';
import { isJiten, readJiten, readJitenWeights } from './jiten';

const DAY = 86_400;
const start = Date.UTC(2026, 0, 1) / 1000;
/** A card as the backup has it: seconds, and one letter for each thing. */
const card = (state: number, more: Record<string, unknown> = {}) => ({
  w: 1_358_280,
  r: 0,
  s: state,
  st: 12.5,
  d: 5.1,
  du: start + 20 * DAY,
  lr: start + 8 * DAY,
  ca: start,
  t: '食べる',
  k: 'たべる',
  l: [
    { r: 3, dt: start + 8 * DAY, d: 2300 },
    { r: 1, dt: start + DAY, d: 4100 },
  ],
  ...more,
});
const file = (cards: unknown[], more: Record<string, unknown> = {}) => ({
  exportDate: '2026-12-22T10:00:00Z',
  totalCards: cards.length,
  cards,
  ...more,
});
const only = (raw: unknown) => readJiten(file([raw])).cards[0];
const history = [
  [(start + DAY) * 1000, 1, 4100, 0],
  [(start + 8 * DAY) * 1000, 3, 2300, 0],
];

test('tells its file from others', () => {
  expect(isJiten(file([]))).toBe(true);
  expect(isJiten({ cards: [card(2)] })).toBe(true);
  expect(isJiten({ cards: [{ key: 'a' }] })).toBe(false);
});

test('gives a word under review with its dates and answers', () => {
  expect(only(card(2))).toEqual({
    word: '食べる',
    reading: 'たべる',
    wordId: 1_358_280,
    state: 'review',
    addedAt: start * 1000,
    dueAt: (start + 20 * DAY) * 1000,
    days: 12,
    reviews: history,
  });
});

test.each([
  ['learning', 1],
  ['relearning', 3],
])('a word they are %s', (_name, state) => {
  const read = only(card(state, { du: start + 8 * DAY + 600 }));
  expect(read).toMatchObject({ state: 'learning', dueAt: (start + 8 * DAY + 600) * 1000, reviews: history });
  expect(read).not.toHaveProperty('days');
});

test('mastered and blacklisted words are vocabulary, without a history', () => {
  expect(only(card(5))).toMatchObject({ state: 'known', word: '食べる' });
  expect(only(card(5))).not.toHaveProperty('reviews');
  expect(only(card(4))).toMatchObject({ state: 'ignored' });
});

test('a paused word is what its last answer left', () => {
  expect(only(card(6))).toMatchObject({ paused: true, state: 'review', days: 12 });
  expect(only(card(6, { du: start + 8 * DAY + 600 }))).toMatchObject({ paused: true, state: 'learning' });
});

test('a word started over there keeps its answers and begins again', () => {
  const again = { lr: undefined, st: undefined, du: start + 30 * DAY };
  expect(only(card(0, again))).toMatchObject({
    state: 'new',
    reviews: [...history, [(start + 30 * DAY) * 1000, 0, 0, 0]],
  });
  expect(only(card(0, { ...again, l: [] }))).not.toHaveProperty('reviews.0');
});

test('brings the meanings they wrote, and says what stays behind', () => {
  const { cards, left } = readJiten(
    file([card(2), card(2, { t: null })], {
      customMeanings: [{ w: 1_358_280, m: 'comer', n: 'mi nota' }],
      customSentences: [{ w: 1_358_280, s: 'a' }],
      kanjiCards: [{ c: '食' }, { c: '猫' }],
    }),
  );
  expect(cards).toMatchObject([{ meaning: 'comer', note: 'mi nota' }]);
  expect(left).toEqual({ noWord: 1, sentences: 1, kanji: 2 });
});

test('a file saved without the words cannot be used, and says why', () => {
  const bare = card(2, { t: undefined, k: undefined });
  expect(() => readJiten(file([bare]))).toThrow(expect.objectContaining({ problem: 'noReadings' }));
  expect(() => readJiten(file([]))).toThrow(expect.objectContaining({ problem: 'empty' }));
});

describe('the parameters they paste', () => {
  test('are the numbers of FSRS-6 or of FSRS-7, however they are separated', () => {
    expect(readJitenWeights(FSRS6_DEFAULT_WEIGHTS.join(', '))).toEqual([...FSRS6_DEFAULT_WEIGHTS]);
    expect(readJitenWeights(`[${FSRS6_DEFAULT_WEIGHTS.join('\n')}]`)).toEqual([...FSRS6_DEFAULT_WEIGHTS]);
    expect(readJitenWeights(FSRS7_DEFAULT_WEIGHTS.join(', '))).toEqual([...FSRS7_DEFAULT_WEIGHTS]);
  });

  test('are no parameters', () => {
    expect(readJitenWeights('0.1, 0.2')).toBe('invalid');
    expect(readJitenWeights(Array(34).fill(0.5).join(','))).toBe('invalid');
    expect(readJitenWeights(Array(21).fill(900).join(','))).toBe('invalid');
  });
});
