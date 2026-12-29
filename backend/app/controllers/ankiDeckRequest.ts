import {
  type AnkiCardSounds,
  ANKI_DECK_BLOCKS,
  type AnkiDeckAnswer,
  type AnkiDeckAnswerResult,
  type AnkiDeckBlock,
  type AnkiDeckCards,
  type AnkiDeckDone,
  type AnkiDeckListing,
  type AnkiDeckLogPart,
  type AnkiDeckLogPlan,
  type AnkiDeckPlan,
  type AnkiDeckRow,
  type AnkiFileMark,
  type AnkiLogRow,
  MAX_DECK_CARDS,
  MAX_DECK_FILE_BYTES,
} from '@brigadasos/nadeshiko-shared/ankiDeck';
import { isStudyRating, MAX_ANSWER_MS, MAX_INTERVAL_DAYS, REVIEW_BATCH_SIZE } from '@brigadasos/nadeshiko-shared/study';
import { InvalidRequestError } from '@app/errors';
import { type Body, isUuid, readId } from '@app/controllers/studyRequest';
import { PART_MS } from '@app/services/anki/deck/log';
import type { Snapshot } from '@app/services/anki/deck/snapshot';
import { isRecord, recordOf } from '@brigadasos/nadeshiko-shared/records';
import { DAY_MS } from '@brigadasos/nadeshiko-shared/studyDay';

/** Reading what the site and the add-on say about the reader's decks. */

const MAX_FILES = 200_000;
/** Files that one request may bring. */
const MAX_SENT_FILES = 1_000;
const MAX_STYLES = 1_000;
/** Decks inside the one the reader chose. */
const MAX_DECKS = 5_000;
const MAX_DAYS = 31;
const MAX_SOUNDS = 200;
const MAX_RESULTS = 500;
/** Cards of one piece of the list, and days: a century of them. */
const MAX_LISTED = 5_000;
const MAX_HISTORY = 36_525;
/** Parts of a history, and answers in one of them. */
const MAX_PARTS = 5_000;
const MAX_LOGGED = 100_000;
/** Of a field that may have anything in it. */
const MAX_WORD = 1_000;
/** Seconds: the longest step there is, a year. */
const LONGEST_STEP = 365 * 86_400;

const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const isIdOfAnki = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) > 0;
const isHash = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{40}$/.test(value);
const isBetween = (value: unknown, min: number, max: number): value is number =>
  Number.isInteger(value) && Number(value) >= min && Number(value) <= max;

function listOf(value: unknown, max: number, what: string): unknown[] {
  if (!Array.isArray(value) || value.length > max) throw new InvalidRequestError(`Expected up to ${max} ${what}`);
  return value;
}

function readEach<T>(value: unknown, max: number, what: string, is: (one: unknown) => one is T): T[] {
  const list = listOf(value, max, what);
  if (!list.every(is)) throw new InvalidRequestError(`Expected a list of ${what}`);
  return list;
}

/** The copy of the deck that a request of the add-on is about. */
function readDeckId(body: Body): number {
  const id = readId(body.deck);
  if (id === null) throw new InvalidRequestError('Expected the deck');
  return id;
}

/**
 * The name of a file as Anki has it, in one form of Unicode, or null when it is none: they are all in one folder. A page
 * asks for it in the form that its card has it, which can be the other one.
 */
export function readFileName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const name = raw.normalize('NFC');
  return name.trim() && name.length <= 255 && !/[\p{Cc}\p{Cs}/\\]/u.test(name) && !/^\.\.?$/.test(name) ? name : null;
}

function readFileMark(raw: unknown): AnkiFileMark {
  const [name, size, modified]: unknown[] = Array.isArray(raw) ? raw : [];
  const at = isNumber(modified) ? Math.trunc(modified) : Number.NaN;
  if (typeof name !== 'string' || !isBetween(size, 0, Number.MAX_SAFE_INTEGER) || !Number.isSafeInteger(at)) {
    throw new InvalidRequestError('Expected the files of the cards');
  }
  // One that can't be here counts as one that does not fit.
  const read = readFileName(name);
  return [read ?? '', read ? size : MAX_DECK_FILE_BYTES + 1, at];
}

export function readPlan(body: Body): AnkiDeckPlan {
  const cards = listOf(body.cards, MAX_DECK_CARDS, 'cards').map((raw): [number, string] => {
    const [id, hash]: unknown[] = Array.isArray(raw) ? raw : [];
    if (!isIdOfAnki(id) || !isHash(hash)) throw new InvalidRequestError('Expected each card with its hash');
    return [id, hash];
  });
  return {
    deck: readDeckId(body),
    cards,
    styles: readEach(body.styles, MAX_STYLES, 'styles', isHash),
    files: listOf(body.files, MAX_FILES, 'files').map(readFileMark),
  };
}

const readSounds = (raw: unknown): Array<string | null> =>
  listOf(raw, MAX_SOUNDS, 'sounds').map((name) => (typeof name === 'string' ? name.slice(0, 255) : null));

function readCard(raw: unknown): AnkiDeckCards['cards'][number] {
  const card = recordOf(raw);
  const { id, note, hash, style, front, back, bodyClass = '' } = card;
  if (
    !isIdOfAnki(id) ||
    !isIdOfAnki(note) ||
    !isHash(hash) ||
    !isHash(style) ||
    typeof front !== 'string' ||
    typeof back !== 'string' ||
    typeof bodyClass !== 'string'
  ) {
    throw new InvalidRequestError('Expected each card as Anki draws it');
  }
  const sounds = recordOf(card.sounds);
  const read: AnkiCardSounds = { front: readSounds(sounds.front), back: readSounds(sounds.back) };
  return { id, note, hash, style, front, back, bodyClass: bodyClass.slice(0, 500), sounds: read };
}

export function readDeckCards(body: Body): AnkiDeckCards {
  const styles = listOf(body.styles, MAX_STYLES, 'styles').map((raw) => {
    const { hash, css }: Body = recordOf(raw);
    if (!isHash(hash) || typeof css !== 'string') throw new InvalidRequestError('Expected each style with its hash');
    // Postgres has no room for these.
    return { hash, css: css.replace(/[\0\p{Cs}]/gu, '') };
  });
  const cards = listOf(body.cards, MAX_DECK_CARDS, 'cards').map(readCard);
  if (new Set(cards.map(({ id }) => id)).size < cards.length) throw new InvalidRequestError('A card comes twice');
  return { deck: readDeckId(body), styles, cards };
}

/** A request that brings files: a line of JSON that says which they are, and then all of them one after another. */
export function splitFiles(body: unknown): { line: Body; bytes: Buffer } {
  const whole = Buffer.isBuffer(body) ? body : Buffer.alloc(0);
  const end = whole.indexOf('\n');
  let line: unknown;
  try {
    line = JSON.parse(whole.subarray(0, Math.max(0, end)).toString('utf8'));
  } catch {
    line = null;
  }
  if (!isRecord(line)) throw new InvalidRequestError('Expected a line that says which files come');
  return { line, bytes: whole.subarray(end + 1) };
}

/** Checks that the files of a request are the ones it says, each once. */
export function checkFiles(files: ReadonlyArray<{ name: string; size: number }>, most: number, bytes: Buffer): void {
  if (files.some(({ size }) => size > most)) throw new InvalidRequestError('A file cannot be kept');
  if (files.reduce((sum, { size }) => sum + size, 0) !== bytes.length) {
    throw new InvalidRequestError('Expected the files one after another');
  }
  if (new Set(files.map(({ name }) => name)).size < files.length) throw new InvalidRequestError('A file comes twice');
}

export function readDeckFiles(body: unknown): { deck: number; files: AnkiFileMark[]; bytes: Buffer } {
  const { line, bytes } = splitFiles(body);
  const files = listOf(line.files, MAX_SENT_FILES, 'files').map(readFileMark);
  checkFiles(
    files.map(([name, size]) => ({ name, size })),
    MAX_DECK_FILE_BYTES,
    bytes,
  );
  return { deck: readDeckId(line), files, bytes };
}

function readRow(raw: unknown, now: number): AnkiDeckRow {
  const row: unknown[] = Array.isArray(raw) ? raw : [];
  const [id, deck, type, queue, due, interval, left, reps, lapses, lastReview, stability, difficulty] = row;
  const numbers = [type, queue, due, interval, left, reps, lapses];
  if (!isIdOfAnki(id) || !isIdOfAnki(deck) || !numbers.every(isNumber)) {
    throw new InvalidRequestError('Expected each card as Anki has it');
  }
  const memory =
    isNumber(stability) && stability > 0 && isNumber(difficulty)
      ? [Math.min(MAX_INTERVAL_DAYS, stability), Math.min(10, Math.max(1, difficulty))]
      : [null, null];
  // The computer may have its clock ahead, and what is answered here from now on has to come after.
  const last = isNumber(lastReview) && lastReview > 0 ? Math.min(lastReview, Math.floor(now / 1000) - 1) : null;
  return [id, deck, ...numbers.map(Math.trunc), last, ...memory] as AnkiDeckRow;
}

/** The deck as it is now in Anki, or why it can't be reviewed here. */
export function readSnapshot(body: Body, now = Date.now()): Snapshot | { deck: number; blocked: AnkiDeckBlock } {
  const deck = readDeckId(body);
  if (body.blocked !== undefined) {
    const blocked = ANKI_DECK_BLOCKS.find((reason) => reason === body.blocked);
    if (!blocked) throw new InvalidRequestError(`Expected one of ${ANKI_DECK_BLOCKS.join(', ')}`);
    return { deck, blocked };
  }
  const { name, ankiId, utcOffset, dayStartHour, today } = body;
  if (typeof name !== 'string' || !name.trim() || name.length > 500 || /[\p{Cc}\p{Cs}]/u.test(name)) {
    throw new InvalidRequestError('Expected the name of the deck');
  }
  if (!isIdOfAnki(ankiId) || !isBetween(today, 0, 100_000)) throw new InvalidRequestError('Expected the deck of Anki');
  if (!isBetween(utcOffset, -12 * 60, 14 * 60) || !isBetween(dayStartHour, 0, 23)) {
    throw new InvalidRequestError("Expected the computer's clock");
  }
  let before = 0;
  const days = listOf(body.days, MAX_DAYS, 'days').map((raw) => {
    const day = recordOf(raw);
    const { ends } = day;
    if (!isNumber(ends) || ends <= before || Math.abs(ends - now) > 2 * MAX_DAYS * DAY_MS) {
      throw new InvalidRequestError('Expected the days in order, with when each one ends');
    }
    before = ends;
    return { ends, cards: [...new Set(readEach(day.cards, MAX_DECK_CARDS, 'cards', isIdOfAnki))] };
  });
  if (days.length === 0) throw new InvalidRequestError('Expected the cards of at least one day');
  const decks = listOf(body.decks, MAX_DECKS, 'decks').map((raw) => {
    const { id, preset, retention, reviewLimit, newLimit }: Body = recordOf(raw);
    if (!isIdOfAnki(id)) throw new InvalidRequestError('Expected the deck of each preset');
    return {
      id,
      preset,
      retention: isNumber(retention) ? retention : null,
      reviewLimit: isNumber(reviewLimit) ? reviewLimit : null,
      newLimit: isNumber(newLimit) ? newLimit : null,
    };
  });
  const ratings = Array.isArray(body.ratings) ? body.ratings.filter((count) => isBetween(count, 0, 1e9)) : [];
  const [again = 0, hard = 0, good = 0, easy = 0]: number[] = ratings;
  return {
    deck,
    name,
    ankiId,
    utcOffset,
    dayStartHour,
    today,
    days,
    decks,
    newCardsIgnoreReviewLimit: body.newCardsIgnoreReviewLimit === true,
    // On, unless the reader has turned it off. An older add-on does not say.
    loadBalancerEnabled: body.loadBalancerEnabled !== false,
    cards: listOf(body.cards, MAX_DECK_CARDS, 'cards').map((raw) => readRow(raw, now)),
    ratings: ratings.length === 4 ? [again, hard, good, easy] : undefined,
  };
}

const isCount = (value: unknown): value is number => isBetween(value, -1e12, 1e12);
const areCounts = (value: unknown, length: number): value is number[] =>
  Array.isArray(value) && value.length === length && value.every(isCount);
const isHour = (value: unknown): value is [number, number, number] => areCounts(value, 3) && isBetween(value[0], 0, 23);

function readDone(raw: unknown): AnkiDeckDone {
  const day: unknown[] = Array.isArray(raw) ? raw : [];
  const [buttons, times, hours] = day.slice(10);
  const isWhole = day.length === 13 && areCounts(day.slice(0, 10), 10) && areCounts(buttons, 16) && areCounts(times, 4);
  if (!isWhole || !Array.isArray(hours) || hours.length > 24 || !hours.every(isHour)) {
    throw new InvalidRequestError('Expected what was done on each day');
  }
  return day as AnkiDeckDone;
}

/** A piece of the list of a deck: all its cards between two numbers. */
export function readListing(body: Body, now = Date.now()): AnkiDeckListing {
  const { today, ends, after = null, until = null, history } = body;
  if (!isBetween(today, 0, 100_000) || !isNumber(ends) || Math.abs(ends - now) > 2 * MAX_DAYS * DAY_MS) {
    throw new InvalidRequestError('Expected which day is today');
  }
  if ((after !== null && !isIdOfAnki(after)) || (until !== null && !isIdOfAnki(until))) {
    throw new InvalidRequestError('Expected the numbers of the cards at each end');
  }
  const cards = listOf(body.cards, MAX_LISTED, 'cards').map((raw) => {
    const { row, note, main, word, reading, wordId }: Body = recordOf(raw);
    if (!isIdOfAnki(note) || typeof word !== 'string')
      throw new InvalidRequestError('Expected each card with its word');
    const text = (value: unknown) =>
      typeof value === 'string' ? value.slice(0, MAX_WORD).replace(/[\0\p{Cs}]/gu, '') : '';
    return {
      row: readRow(row, now),
      note,
      main: main === true,
      word: text(word),
      reading: text(reading),
      wordId: isBetween(wordId, 1, 2 ** 31 - 1) ? wordId : null,
    };
  });
  const ids = cards.map(({ row: [id] }) => id);
  if (new Set(ids).size < ids.length || ids.some((id) => id <= (after ?? 0) || id > (until ?? id))) {
    throw new InvalidRequestError('Expected each card once, between those numbers');
  }
  const days = history == null ? null : listOf(history, MAX_HISTORY, 'days').map(readDone);
  return { deck: readDeckId(body), today, ends, after, until, cards, history: days };
}

const isPart = (value: unknown): value is number => isBetween(value, 0, MAX_PARTS);

/** The parts that the history of a deck has. */
export function readLogPlan(body: Body): AnkiDeckLogPlan {
  const parts = listOf(body.parts, MAX_PARTS, 'parts').map((raw): [number, string, number] => {
    const [part, mark, answers]: unknown[] = Array.isArray(raw) ? raw : [];
    if (!isPart(part) || !isHash(mark) || !isBetween(answers, 0, MAX_LOGGED)) {
      throw new InvalidRequestError('Expected each part of the history with its mark');
    }
    return [part, mark, answers];
  });
  if (new Set(parts.map(([part]) => part)).size < parts.length) throw new InvalidRequestError('A part comes twice');
  return { deck: readDeckId(body), parts };
}

/** One of those parts. */
export function readLogPart(body: Body): AnkiDeckLogPart {
  const { part, mark } = body;
  if (!isPart(part) || !isHash(mark)) throw new InvalidRequestError('Expected which part of the history it is');
  let before = part * PART_MS - 1;
  const answers = listOf(body.answers, MAX_LOGGED, 'answers').map((raw) => {
    const row: unknown[] = Array.isArray(raw) ? raw : [];
    const [at] = row;
    if (row.length !== 8 || !row.every(isNumber) || !isBetween(at, before + 1, (part + 1) * PART_MS - 1)) {
      throw new InvalidRequestError('Expected the answers of those days, the oldest first');
    }
    before = at;
    return row.map(Math.trunc) as AnkiLogRow;
  });
  return { deck: readDeckId(body), part, mark, answers };
}

export function readAnswerResults(body: Body): AnkiDeckAnswerResult[] {
  return listOf(body.results, MAX_RESULTS, 'answers').map((raw) => {
    const { id, row, refused }: Body = recordOf(raw);
    if (isUuid(id) && refused === 'gone') return { id: id.toLowerCase(), refused };
    if (isUuid(id) && isIdOfAnki(row)) return { id: id.toLowerCase(), row };
    throw new InvalidRequestError('Expected what became of each answer');
  });
}

function readAnswer(raw: unknown): AnkiDeckAnswer {
  const { clientId, card, deck, rating, reviewedAt, durationMs, interval }: Body = recordOf(raw);
  if (
    !isUuid(clientId) ||
    !isIdOfAnki(card) ||
    !isStudyRating(rating) ||
    !isNumber(reviewedAt) ||
    reviewedAt < Date.UTC(2020, 0) ||
    !isBetween(interval, -LONGEST_STEP, MAX_INTERVAL_DAYS) ||
    interval === 0
  ) {
    throw new InvalidRequestError('Invalid review');
  }
  return {
    clientId: clientId.toLowerCase(),
    card,
    deck: readId(deck),
    rating,
    reviewedAt: Math.round(reviewedAt),
    durationMs: isNumber(durationMs) ? Math.round(Math.min(MAX_ANSWER_MS, Math.max(0, durationMs))) : 0,
    interval,
  };
}

export function readDeckAnswers(body: Body): AnkiDeckAnswer[] {
  const answers = listOf(body.reviews, REVIEW_BATCH_SIZE, 'reviews').map(readAnswer);
  if (answers.length === 0) throw new InvalidRequestError('Expected some reviews');
  return answers;
}

/** The cards that the page still holds. */
export const readHeldCards = (body: Body): number[] => readEach(body.have ?? [], 500, 'cards', isIdOfAnki);
