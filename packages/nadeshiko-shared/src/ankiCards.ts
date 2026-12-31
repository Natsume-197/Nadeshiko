import { type FsrsVersion, versionOf } from './fsrs';
import { ankiFsrs6Weights } from './fsrs6';
import { readFsrs7Weights } from './fsrs7';
import { toHiragana } from './kana';
import { MAX_INTERVAL_DAYS } from './study';
import {
  dateOf,
  daysBetween,
  historyOf,
  type ImportedCard,
  type ImportedReview,
  type ImportedSettings,
} from './studyImport';
import { recordOf } from './records';
import { DAY_MS } from './studyDay';

/**
 * What the study takes from Anki. The site reads its cards from a file or through AnkiConnect, and the add-on sends them:
 * the same card always comes the same (task 73).
 */

export const NEW = 0;
export const REVIEW = 2;
export const SUSPENDED = -1;

/** The wide letters of ＣＤ and ＯＫ too. */
export const HAS_JAPANESE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}Ａ-Ｚａ-ｚ]/u;
export const HAS_KANJI = /\p{Script=Han}/u;
const KANA = /^[\p{Script=Hiragana}\p{Script=Katakana}ー・]+$/u;
const SENTENCE = /[。！？!?]/;
const LONGEST_WORD = 16;
/** The word of a sentence, in bold, underlined, highlighted as Senren does it, or as a gap to fill. */
export const MARKED =
  /<(?:(?:b|strong|u)\b|span\b[^<>]{0,200}?\bhighlight\b)[^<>]*>([^<]+)<\/(?:b|strong|u|span)>|\{\{c\d+::([^:{}]+)(?:::[^{}]*)?\}\}/i;
/** Anki's way to write how something is read: ` 食[た]べる`. */
export const FURIGANA = / ?([^\s[\]]{1,40})\[([^\]\n]{1,100})\]/g;
/** The same after the word: `食べる（たべる）`. */
const READING_AFTER = /[^\s（(【][（(【]([^）)】]+)[）)】]\s*$/;
/** What is left of a field's line once it is clearly no word. */
const LONGEST_LINE = 200;
const ENTITIES: ReadonlyMap<string, string> = new Map([
  ['nbsp', ' '],
  ['lt', '<'],
  ['gt', '>'],
  ['quot', '"'],
  ['apos', "'"],
  ['amp', '&'],
]);
const LAST_CHARACTER = 0x10ffff;

/** The characters that HTML writes by name or by number, as they are read. */
export const withoutEntities = (html: string): string =>
  html.replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|(nbsp|lt|gt|quot|apos|amp));/gi, (whole, ten, sixteen, name) => {
    if (name) return ENTITIES.get(name.toLowerCase()) ?? whole;
    const code = ten ? Number(ten) : Number.parseInt(sixteen, 16);
    return code <= LAST_CHARACTER ? String.fromCodePoint(code) : '';
  });

export interface FieldWord {
  word: string;
  /** How it is read, when the field says it too. */
  reading?: string;
}

export const isWord = ({ word }: FieldWord) =>
  word.length <= LONGEST_WORD && HAS_JAPANESE.test(word) && !SENTENCE.test(word);

/** A word without what is written beside it, as how it is read. */
export const withoutExtras = (text: string) =>
  text
    .replace(/[（(【][^）)】]{0,200}[）)】]|\[[^\]]{0,200}\]|\s/g, '')
    .replace(/^[〜～~・…]+|(?<![〜～~・…])[〜～~・…]+$/g, '');

export function firstWord(html: string): FieldWord {
  const lines = withoutEntities(
    html
      .replace(/\[sound:[^\]]*\]|<rp\b[^>]*>.*?<\/rp>/gis, '')
      .replace(/<ruby\b[^>]*>/gi, ' ')
      .replace(/<rt\b[^>]*>(.*?)<\/rt>/gis, '[$1]')
      .replace(/<\/?(?:br|div|p|li)\b[^>]*>/gi, '\n')
      .replace(/<[^>]*>/g, ''),
  ).split(/[\n、,;；/／]/);
  const text = lines.find((line) => HAS_JAPANESE.test(line))?.slice(0, LONGEST_LINE) ?? '';
  const word = withoutExtras(text.replace(FURIGANA, '$1'));
  const above = [...text.matchAll(FURIGANA)].map((match) => match[2] ?? '');
  const reading =
    above.length > 0 && above.every((one) => KANA.test(one))
      ? withoutExtras(text.replace(FURIGANA, '$2'))
      : READING_AFTER.exec(text)?.[1]?.trim();
  return reading && reading !== word && KANA.test(reading) ? { word, reading } : { word };
}

/** The word in a field: the first one when there are several, and the marked one when it has a whole sentence. */
export function wordIn(field: string): FieldWord {
  const whole = firstWord(field);
  if (isWord(whole)) return whole;
  const marked = MARKED.exec(field);
  const target = marked?.[1] ?? marked?.[2] ?? '';
  return HAS_JAPANESE.test(target) ? firstWord(target) : whole;
}

/** Whether `reading` can be how `word` is read: its kana are there, in the same order, with something for its kanji. */
export function canRead(word: string, reading: string | undefined): reading is string {
  if (!reading || reading.length > 40 || !KANA.test(reading)) return false;
  // The small ke of 一ヶ月 is read か.
  const [first = '', ...kana] = toHiragana(word).split(/(?:[^\p{Script=Hiragana}ー]|[ゕゖ])+/u);
  const text = toHiragana(reading);
  const last = kana.pop();
  if (last === undefined) return text === first;
  if (!text.startsWith(first) || !text.endsWith(last)) return false;
  let end = first.length;
  for (const part of kana) {
    const start = text.indexOf(part, end + 1);
    if (start < 0) return false;
    end = start + part.length;
  }
  return end < text.length - last.length;
}

/** The readings a field may be saying: the one next to a word, or the field itself. */
export const readingsIn = (field = ''): Array<string | undefined> => {
  const { word, reading } = wordIn(field);
  return [reading, word];
};

/** The word of a note and how it is read, from the field with the word and the one with its reading. */
export function wordOf(wordField: string, readingField?: string): FieldWord {
  const { word, reading } = wordIn(wordField);
  return { word, reading: [reading, ...readingsIn(readingField)].find((one) => canRead(word, one)) };
}

export interface AnkiAnswer {
  at: number;
  ease: number;
  interval: number;
  /** What the card had before this answer, days when positive. */
  lastInterval: number;
  factor: number;
  ms: number;
  kind: number;
}

/** What an answer was given to: a card in its first steps, one learned before, one back in the steps after a failure, or
 * one of a filtered deck. The last kind is no answer. */
const LEARNING = 0;
const REVIEWED = 1;
const RELEARNING = 2;
const FILTERED = 3;
const BY_HAND = 4;

const DAY_SECONDS = 86_400;
/** Days of the longest step that anybody has. */
const LONGEST_STEP = 365;

/** Extra practice in a filtered deck, which Anki itself leaves out of the schedule. */
export const isPractice = ({ ease, factor, kind }: AnkiAnswer) => ease > 0 && kind === FILTERED && factor === 0;

/** Anki's history of a card as answers. What only moves its date is not one. */
export function answersOf(log: readonly AnkiAnswer[]): ImportedReview[] {
  const reviews: ImportedReview[] = [];
  /** The kind of what happened to it last. */
  let before: number | undefined;
  for (const answer of log) {
    const { at, ease, interval, lastInterval, factor, ms, kind } = answer;
    const date = dateOf(at);
    if (date === undefined || isPractice(answer)) continue;
    const given = Math.min(interval, MAX_INTERVAL_DAYS);
    const last = reviews.at(-1);
    if (ease >= 1 && ease <= 4) {
      // It begins with a review when the older answers are gone: the card came already learned, that many days before.
      const cameLearned = !last && lastInterval > 0 && (kind === REVIEWED || kind === FILTERED);
      const learnedAt = cameLearned ? dateOf(date - lastInterval * DAY_MS) : undefined;
      if (learnedAt) reviews.push([learnedAt, 0, 0, lastInterval]);
      if (last && last[1] > 0) {
        // Learned from the start after it had left its steps: older versions do not write down that it was started over.
        if (kind === LEARNING && before !== LEARNING) reviews.push([date - 1, 0, 0, 0]);
        // Still in its steps, so the days that it had were one. Anki writes them like the ones of a learned card.
        else if ((kind === LEARNING || kind === RELEARNING) && last[3] > 0 && last[3] <= LONGEST_STEP) {
          last[3] *= -DAY_SECONDS;
        }
      }
      reviews.push([date, ease, Math.max(0, ms), given]);
    } else if (kind === BY_HAND) {
      const begins = !last || (last[1] === 0 && last[3] === 0);
      // Without a factor it was started over. With one its date was set by hand, and that only counts when it is how
      // the card began: it came already learned.
      if (factor === 0) reviews.push([date, 0, 0, 0]);
      else if (begins && given > 0) reviews.push([date, 0, 0, given]);
    }
    before = kind;
  }
  return reviews;
}

/** Numbers this big are moments in seconds; smaller ones are days since the collection began. */
const IS_MOMENT = 1_000_000_000;

/** Where a card is, as its row says it. */
export interface AnkiPlace {
  type: number;
  queue: number;
  due: number;
  interval: number;
}

type Schedule = Pick<ImportedCard, 'state' | 'paused' | 'dueAt' | 'days'>;

function scheduleOf(row: AnkiPlace, log: readonly AnkiAnswer[], dayAt: (day: number) => number | undefined): Schedule {
  const paused = row.queue === SUSPENDED ? { paused: true } : {};
  if (row.type === NEW) return { ...paused, state: 'new' };
  const isMoment = row.due > IS_MOMENT;
  const dueAt = dateOf(isMoment ? row.due * 1000 : dayAt(row.due));
  if (row.type !== REVIEW || isMoment) return { ...paused, dueAt, state: 'learning' };
  // A new card whose date was set by hand has no interval: it is the days from then to its date. And one lent to a
  // filtered deck may hide its date: it is its interval, counted from its last answer.
  const last = log.at(-1)?.at;
  const days = row.interval || (last && dueAt ? daysBetween(last, dueAt) : 0);
  return {
    ...paused,
    dueAt: dueAt ?? (last && last + days * DAY_MS),
    state: 'review',
    days: Math.min(Math.max(1, days), MAX_INTERVAL_DAYS),
  };
}

/** What a card has gone through and when it comes back. `dayAt` says when a day of the collection comes, if it is known. */
export function studiedOf(
  place: AnkiPlace,
  log: readonly AnkiAnswer[],
  dayAt: (day: number) => number | undefined,
): Schedule & Pick<ImportedCard, 'addedAt' | 'reviews'> {
  const reviews = historyOf(answersOf(log));
  return { ...scheduleOf(place, log, dayAt), addedAt: reviews?.[0]?.[0], reviews };
}

const numberOf = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined;

/** Anki keeps these numbers in few bits: 0.9 comes back as 0.8999999762. */
const rounded = (value: number) => Math.round(value * 1000) / 1000;

const stepsOf = (raw: unknown): number[] | undefined =>
  Array.isArray(raw)
    ? raw
        .map((step) => rounded(numberOf(step) ?? 0))
        .filter((step) => step > 0 && step <= 1440)
        .slice(0, 6)
    : undefined;

/** The easy days, Sunday first. Anki has them from Monday on: 1 is a normal day, 0 one with as little as it can, and
 * anything else one with less. All of them the same is none. */
export function easyDaysOf(raw: unknown): number[] | undefined {
  const days = (Array.isArray(raw) ? raw : []).map((share) => (share === 1 || share === 0 ? share : 0.5));
  if (days.length !== 7 || days.every((share) => share === days[0])) return undefined;
  return [...days.slice(6), ...days.slice(0, 6)];
}

/** What an Anki says apart from the preset of a deck. */
export interface AnkiOwn extends Pick<ImportedSettings, 'retention' | 'dayStartHour'> {
  /** The FSRS that a deck without weights of its own goes by there. False when that Anki has it off, and nothing when it
   * is not known. */
  fsrs?: FsrsVersion | false;
}

/** How a deck is set up there, from its preset as Anki writes it in JSON and from what it says apart. */
export function ankiSettings(preset: unknown, own: AnkiOwn = {}): ImportedSettings | null {
  const all = recordOf(preset);
  const fresh = recordOf(all.new);
  const lapse = recordOf(all.lapse);
  const retention = own.retention ?? numberOf(all.desiredRetention);
  const longest = numberOf(recordOf(all.rev).maxIvl);
  // Those of FSRS-7, 6, 5 and 4.5. A deck that nobody has optimised since still goes by the old ones, and all of them
  // stay there when FSRS is turned off.
  const written =
    readFsrs7Weights(all.fsrsParams7) ??
    [all.fsrsParams6, all.fsrsParams5, all.fsrsWeights].map(ankiFsrs6Weights).find(Boolean);
  const weights = own.fsrs === false ? undefined : (written ?? undefined);
  const settings: ImportedSettings = {
    fsrs: weights ? versionOf(weights) : own.fsrs || undefined,
    weights,
    retention: retention && rounded(retention),
    dayStartHour: own.dayStartHour,
    newPerDay: numberOf(fresh.perDay),
    learningSteps: stepsOf(fresh.delays),
    relearningSteps: stepsOf(lapse.delays),
    // A hundred years is how Anki says that there is none.
    longestWait: longest && longest < MAX_INTERVAL_DAYS ? longest : undefined,
    weekdayLoad: easyDaysOf(all.easyDaysPercentages),
  };
  return Object.values(settings).some((value) => value !== undefined) ? settings : null;
}
