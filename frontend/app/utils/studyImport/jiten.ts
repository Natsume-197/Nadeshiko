import { readWeights } from '@brigadasos/nadeshiko-shared/fsrs';
import { MAX_INTERVAL_DAYS } from '@brigadasos/nadeshiko-shared/study';
import {
  dateOf,
  daysBetween,
  historyOf,
  type ImportedCard,
  type ImportedReview,
} from '@brigadasos/nadeshiko-shared/studyImport';
import {
  dictionaryNumber,
  finish,
  leave,
  MAX_MEANING,
  MAX_NOTE,
  MAX_WORD,
  numberOf,
  type ReadCards,
  recordsOf,
  textOf,
  UnusableFileError,
} from '~/utils/studyImport/cards';

/**
 * Jiten's "Complete Backup". Times are in seconds and durations in milliseconds, and one letter means different things
 * on a card and on its answers: `r` is a reading on the first and the rating on the second.
 */

const LEARNING = 1;
const REVIEW = 2;
const RELEARNING = 3;
const BLACKLISTED = 4;
const MASTERED = 5;
const SUSPENDED = 6;

export const isJiten = (file: Record<string, unknown>): boolean =>
  Array.isArray(file.cards) && ('exportDate' in file || recordsOf(file.cards)[0]?.w !== undefined);

const seconds = (value: unknown) => dateOf((numberOf(value) ?? 0) * 1000);

function answersOf(card: Record<string, unknown>): ImportedReview[] {
  return recordsOf(card.l).flatMap((log): ImportedReview[] => {
    const at = seconds(log.dt);
    const rating = numberOf(log.r) ?? 0;
    if (at === undefined || ![1, 2, 3, 4].includes(rating)) return [];
    return [[at, rating, Math.max(0, Math.round(numberOf(log.d) ?? 0)), 0]];
  });
}

function readCard(card: Record<string, unknown>, word: string): ImportedCard {
  const base = {
    word,
    reading: textOf(card.k, MAX_WORD),
    wordId: dictionaryNumber(card.w),
    addedAt: seconds(card.ca),
  };
  if (card.s === BLACKLISTED) return { ...base, state: 'ignored' };
  if (card.s === MASTERED) return { ...base, state: 'known' };

  const answers = answersOf(card);
  const paused = card.s === SUSPENDED ? { paused: true } : {};
  const last = seconds(card.lr);
  const dueAt = seconds(card.du);
  if (last === undefined) {
    // Started over there: its old answers are still in the file, and must not bring the memory back.
    if (answers.length > 0) answers.push([Math.max(dueAt ?? 0, ...answers.map(([at]) => at + 1000)), 0, 0, 0]);
    return { ...base, ...paused, state: 'new', reviews: historyOf(answers) };
  }

  const reviews = historyOf(answers);
  const days = dueAt === undefined ? undefined : Math.min(daysBetween(last, dueAt), MAX_INTERVAL_DAYS);
  // What a paused card was before is not written: an hour or two away is still being learnt.
  const learning =
    card.s === LEARNING ||
    card.s === RELEARNING ||
    (card.s !== REVIEW && (reviews?.at(-1)?.[1] === 1 || (dueAt !== undefined && dueAt - last < 43_200_000)));
  return learning
    ? { ...base, ...paused, state: 'learning', dueAt, reviews }
    : { ...base, ...paused, state: 'review', dueAt, days, reviews };
}

export function readJiten(file: Record<string, unknown>): ReadCards {
  const all = recordsOf(file.cards);
  if (all.length > 0 && !all.some((card) => textOf(card.t, MAX_WORD))) throw new UnusableFileError('noReadings');

  const own = new Map(recordsOf(file.customMeanings).map((item) => [item.w, item]));
  const left: ReadCards['left'] = {};
  const cards: ImportedCard[] = [];
  for (const card of all) {
    const word = textOf(card.t, MAX_WORD);
    if (!word) {
      leave(left, 'noWord');
      continue;
    }
    const written = own.get(card.w);
    cards.push({
      ...readCard(card, word),
      meaning: textOf(written?.m, MAX_MEANING),
      note: textOf(written?.n, MAX_NOTE),
    });
  }
  leave(left, 'kanji', recordsOf(file.kanjiCards).length);
  leave(left, 'sentences', recordsOf(file.customSentences).length);
  return finish(cards, left);
}

/** Jiten's "Raw Parameters" as the reader pasted them: 21 for FSRS-6, or 34 for FSRS-7. */
export function readJitenWeights(text: string): number[] | 'invalid' {
  const numbers = text.split(/[^\d.eE+-]+/).filter(Boolean);
  return (numbers.length !== 19 && readWeights(numbers)) || 'invalid';
}
