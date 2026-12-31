import { FSRS_VERSIONS, readWeights, versionOf } from '@brigadasos/nadeshiko-shared/fsrs';
import { isPacked } from '@brigadasos/nadeshiko-shared/packText';
import {
  isNoteNumber,
  isStudyRating,
  MAX_INTERVAL_DAYS,
  MAX_NEW_PER_DAY,
  MAX_RETENTION,
  MIN_RETENTION,
  parseStudyCardKey,
} from '@brigadasos/nadeshiko-shared/study';
import { DECK_NAME_LENGTH } from '@brigadasos/nadeshiko-shared/studyApi';
import { isTimeZone, HOUR_MS } from '@brigadasos/nadeshiko-shared/studyDay';
import {
  IMPORT_CHUNK_CARDS,
  IMPORT_MAX_CARDS,
  IMPORT_MAX_REVIEWS,
  IMPORT_SOURCES,
  type ImportedCard,
  type ImportedFile,
  type ImportedLook,
  type ImportedNoteType,
  type ImportedReview,
  type ImportedScene,
  type ImportedSettings,
  type ImportStart,
  MAX_MEANING,
  MAX_NOTE,
  MAX_NOTE_CHARS,
  MAX_NOTE_FILES,
  MAX_NOTE_TYPE_CHARS,
  MAX_NOTE_TYPES,
  MAX_OWN_FILE_BYTES,
  MAX_TITLE,
} from '@brigadasos/nadeshiko-shared/studyImport';
import { InvalidRequestError } from '@app/errors';
import { readFileName } from '@app/controllers/ankiDeckRequest';
import { isPublicId, isUuid, type Body, textOf } from '@app/controllers/studyRequest';
import { STUDY_ORIGINS } from '@app/services/study/cards';
import { isRecord } from '@brigadasos/nadeshiko-shared/records';

/**
 * Reading what the browser found in a file. A file can say anything: a value that makes no sense is taken as missing,
 * and only what is not a card at all is refused.
 */

const STATES: readonly ImportedCard['state'][] = ['new', 'learning', 'review', 'known', 'ignored'];
const FIRST_DATE = Date.UTC(2000, 0, 1);
const LAST_DATE = Date.UTC(2200, 0, 1);
/** A learning step is never this long. */
const YEAR_S = 31_536_000;
/** An answer can take longer in another app than here: in Anki, as long as its reader decides. */

const numberIn = (value: unknown, min: number, max: number): number | undefined =>
  typeof value === 'number' && value >= min && value <= max ? value : undefined;

const integerIn = (value: unknown, min: number, max: number): number | undefined => {
  const number = numberIn(value, min, max);
  return number === undefined ? undefined : Math.round(number);
};

const dateOf = (value: unknown) => integerIn(value, FIRST_DATE, LAST_DATE);

function answerOf(raw: unknown): ImportedReview[] {
  if (!Array.isArray(raw)) return [];
  const [when, rating, ms, interval, id, segment, origin]: unknown[] = raw;
  const at = dateOf(when);
  if (at === undefined || (rating !== 0 && !isStudyRating(rating))) return [];
  const duration = Math.min(HOUR_MS, integerIn(ms, 0, Number.MAX_VALUE) ?? 0);
  const given = integerIn(interval, -YEAR_S, MAX_INTERVAL_DAYS) ?? 0;
  if (!isUuid(id)) return [[at, rating, duration, given]];
  return [
    [at, rating, duration, given, id.toLowerCase(), isPublicId(segment) ? segment : null, textOf(origin, 16) ?? ''],
  ];
}

/** One too big to come is left out. A picture is made smaller on its way, so it can be a few times that size. */
function fileOf(raw: unknown, most = MAX_OWN_FILE_BYTES): ImportedFile | undefined {
  const [given, bytes]: unknown[] = Array.isArray(raw) ? raw : [];
  const name = readFileName(given);
  const size = integerIn(bytes, 0, Number.MAX_SAFE_INTEGER) ?? 0;
  return name !== null && size <= most ? [name, size] : undefined;
}

/** What the card had of its own. The place of the word in its sentence only counts if the sentence is still whole. */
function sceneOf(raw: unknown): ImportedScene | undefined {
  if (!isRecord(raw)) return undefined;
  const sentence = textOf(raw.sentence, 500);
  const [from, to]: unknown[] = Array.isArray(raw.marked) ? raw.marked : [];
  const start = integerIn(from, 0, 500);
  const end = integerIn(to, 1, 500);
  const isPlace = start !== undefined && end !== undefined && start < end && sentence === raw.sentence;
  const scene: ImportedScene = {
    sentence,
    marked: isPlace && end <= (sentence?.length ?? 0) ? [start, end] : undefined,
    translation: textOf(raw.translation, 500),
    picture: fileOf(raw.picture, 4 * MAX_OWN_FILE_BYTES),
    sound: fileOf(raw.sound),
    wordSound: fileOf(raw.wordSound),
  };
  return scene.picture || scene.sound || scene.wordSound ? scene : undefined;
}

/** The files that a template or a note names. A picture is made smaller on its way, and nothing else is. */
const filesOf = (raw: unknown, most: number): ImportedFile[] =>
  (Array.isArray(raw) ? raw.slice(0, most) : [])
    .map((file: unknown) => fileOf(file, 4 * MAX_OWN_FILE_BYTES))
    .filter((file) => file !== undefined);

/** How the card looked there. Without the number of its note, or of which one of its cards it is, nobody can tell. */
function lookOf(raw: unknown): ImportedLook | undefined {
  if (!isRecord(raw)) return undefined;
  const type = integerIn(raw.type, 0, MAX_NOTE_TYPES - 1);
  const ord = integerIn(raw.ord, 0, 9_998);
  if (type === undefined || ord === undefined || typeof raw.note !== 'number' || !isNoteNumber(raw.note))
    return undefined;
  const { text } = raw;
  const isText = isRecord(text) && isPacked(text.data) && text.data.length <= MAX_NOTE_CHARS;
  return {
    type,
    note: raw.note,
    ord,
    deck: textOf(raw.deck, 255),
    text: isText
      ? { title: textOf(text.title, MAX_TITLE), data: String(text.data), files: filesOf(text.files, MAX_NOTE_FILES) }
      : undefined,
  };
}

function noteTypesOf(raw: unknown): ImportedNoteType[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || raw.length > MAX_NOTE_TYPES) {
    throw new InvalidRequestError(`Expected up to ${MAX_NOTE_TYPES} kinds of note`);
  }
  return raw.map((type: unknown) => {
    const data = isRecord(type) && isPacked(type.data) && type.data.length <= MAX_NOTE_TYPE_CHARS ? type.data : null;
    if (!isRecord(type) || data === null) throw new InvalidRequestError('Expected what each kind of note is like');
    return { name: textOf(type.name, 255) ?? '', data, files: filesOf(type.files, 10 * MAX_NOTE_FILES) };
  });
}

function cardOf(raw: unknown): ImportedCard {
  const state = isRecord(raw) ? STATES.find((name) => name === raw.state) : undefined;
  if (!isRecord(raw) || typeof raw.word !== 'string' || !state) throw new InvalidRequestError('Expected cards');
  const answers = Array.isArray(raw.reviews) ? raw.reviews.flatMap(answerOf) : [];
  const key = textOf(raw.key, 120);
  return {
    word: textOf(raw.word, 80) ?? '',
    reading: textOf(raw.reading, 80),
    wordId: integerIn(raw.wordId, 1, 2_147_483_647),
    state,
    paused: raw.paused === true || undefined,
    dueAt: dateOf(raw.dueAt),
    days: integerIn(raw.days, 1, MAX_INTERVAL_DAYS),
    addedAt: dateOf(raw.addedAt),
    reviews: answers.sort((a, b) => a[0] - b[0]).slice(-IMPORT_MAX_REVIEWS),
    meaning: textOf(raw.meaning, MAX_MEANING),
    note: textOf(raw.note, MAX_NOTE),
    deck: textOf(raw.deck, DECK_NAME_LENGTH),
    own: sceneOf(raw.own),
    look: lookOf(raw.look),
    key: parseStudyCardKey(key) ? key : undefined,
    addedFrom: STUDY_ORIGINS.find((origin) => origin === raw.addedFrom),
    segment: isPublicId(raw.segment) ? raw.segment : undefined,
    pinned: raw.pinned === true || undefined,
  };
}

/** Minutes of the steps our settings take. */
const stepsOf = (value: unknown): number[] | undefined =>
  Array.isArray(value) ? value.filter((step) => numberIn(step, 0.1, 1440) !== undefined).slice(0, 6) : undefined;

/** Not all of them can be of rest. */
const isWeek = (value: unknown): value is number[] =>
  Array.isArray(value) &&
  value.length === 7 &&
  value.every((share) => numberIn(share, 0, 1) !== undefined) &&
  value.some((share) => share > 0);

/** Kept inside our own limits: 99% of answers right is 97% here. */
function settingsOf(raw: unknown): ImportedSettings | null {
  if (!isRecord(raw)) return null;
  const retention = numberIn(raw.retention, 0.5, 1);
  const newPerDay = integerIn(raw.newPerDay, 0, Number.MAX_VALUE);
  const weights = readWeights(raw.weights) ?? undefined;
  const settings: ImportedSettings = {
    fsrs: weights ? versionOf(weights) : FSRS_VERSIONS.find((version) => version === raw.fsrs),
    weights,
    retention: retention && Math.min(MAX_RETENTION, Math.max(MIN_RETENTION, retention)),
    dayStartHour: integerIn(raw.dayStartHour, 0, 23),
    newPerDay: newPerDay && Math.min(MAX_NEW_PER_DAY, newPerDay),
    learningSteps: stepsOf(raw.learningSteps),
    relearningSteps: stepsOf(raw.relearningSteps),
    longestWait: integerIn(raw.longestWait, 1, MAX_INTERVAL_DAYS),
    weekdayLoad: isWeek(raw.weekdayLoad) ? raw.weekdayLoad : undefined,
  };
  return Object.values(settings).some((value) => value !== undefined) ? settings : null;
}

/** `least`: a file without cards never gets here, but the reader waits for what their Anki says of those decks. */
export function readImportStart(body: Body, least = 1): ImportStart {
  const source = IMPORT_SOURCES.find((name) => name === body.source);
  const cards = integerIn(body.cards, least, IMPORT_MAX_CARDS);
  if (!source || cards === undefined)
    throw new InvalidRequestError(`Expected a source and up to ${IMPORT_MAX_CARDS} cards`);
  return {
    source,
    cards,
    settings: settingsOf(body.settings),
    timeZone: isTimeZone(body.timeZone) ? body.timeZone : undefined,
    deck: textOf(body.deck, DECK_NAME_LENGTH),
    types: noteTypesOf(body.types),
  };
}

export function readImportCards(body: Body): { from: number; cards: ImportedCard[] } {
  const from = integerIn(body.from, 0, IMPORT_MAX_CARDS);
  if (from === undefined || !Array.isArray(body.cards) || body.cards.length > IMPORT_CHUNK_CARDS) {
    throw new InvalidRequestError(`Expected where they go and up to ${IMPORT_CHUNK_CARDS} cards`);
  }
  return { from, cards: body.cards.map(cardOf) };
}
