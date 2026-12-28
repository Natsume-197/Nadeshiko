import { dateOf, historyOf, type ImportedCard, type ImportedReview } from '@brigadasos/nadeshiko-shared/studyImport';
import {
  dictionaryNumber,
  finish,
  leave,
  MAX_WORD,
  numberOf,
  type ReadCards,
  recordsOf,
  textOf,
} from '~/utils/studyImport/cards';

/** jpdb's `reviews.json`: every answer to every word, without the dates they come back on. */

/** `known` and `unknown` are what the reader said the first time they saw the word. */
const RATINGS: ReadonlyMap<unknown, number> = new Map([
  ['unknown', 1],
  ['nothing', 1],
  ['something', 1],
  ['fail', 1],
  ['hard', 2],
  ['okay', 3],
  ['pass', 3],
  ['easy', 4],
  ['known', 4],
  // The word was taken back to the start.
  ['abandoned', 0],
]);

const WORDS = 'cards_vocabulary_jp_en';
const REVERSE = 'cards_vocabulary_en_jp';
const KANJI = ['cards_kanji_keyword_char', 'cards_kanji_char_keyword'];

export const isJpdb = (file: Record<string, unknown>): boolean => Array.isArray(file[WORDS]);

export function readJpdb(file: Record<string, unknown>): ReadCards {
  const left: ReadCards['left'] = {};
  const cards: ImportedCard[] = [];
  for (const card of recordsOf(file[WORDS])) {
    const word = textOf(card.spelling, MAX_WORD);
    if (!word) {
      leave(left, 'noWord');
      continue;
    }
    const answers: ImportedReview[] = [];
    for (const { timestamp, grade } of recordsOf(card.reviews)) {
      const at = dateOf((numberOf(timestamp) ?? 0) * 1000);
      const rating = RATINGS.get(grade);
      if (at === undefined || rating === undefined) leave(left, 'answers');
      else answers.push([at, rating, 0, 0]);
    }
    const reviews = historyOf(answers);
    const last = reviews?.at(-1)?.[1] ?? 0;
    cards.push({
      word,
      reading: textOf(card.reading, MAX_WORD),
      wordId: dictionaryNumber(card.vid),
      state: last === 0 ? 'new' : last === 1 ? 'learning' : 'review',
      addedAt: reviews?.[0]?.[0],
      reviews,
    });
  }
  leave(left, 'reverse', recordsOf(file[REVERSE]).length);
  // Both directions of a kanji count once.
  leave(left, 'kanji', new Set(KANJI.flatMap((list) => recordsOf(file[list]).map((card) => card.character))).size);
  return finish(cards, left);
}
