import { deviceTimeZone, STUDY_API } from '~/utils/study';
import type {
  CardCount,
  CardStats,
  GivenAnswer,
  Spread,
  StatsRange,
  StudyCalendar,
  StudyHistory,
  StudyStats,
  WordsKnown,
} from '@brigadasos/nadeshiko-shared/studyApi';

export {
  ANSWER_KINDS,
  type AnswerKind,
  BUTTON_KINDS,
  type ByKind,
  CARD_COUNTS,
  type CardCount,
  type CardStats,
  type GivenAnswer,
  MEMORY_TIMES,
  pointsFor,
  type Rate,
  type Spread,
  STATS_RANGES,
  type StatsRange,
  type StudyCalendar,
  type StudyHistory,
  type StudyStats,
  type WordsKnown,
} from '@brigadasos/nadeshiko-shared/studyApi';

/** What a reader's answers add up to (`/v1/user/study/stats`): its calls, and how its charts are cut and named. */

export interface AnswerPage {
  answers: GivenAnswer[];
  /** Whether there are older ones. */
  more: boolean;
}

const ask = <T>(path: string, query: Record<string, unknown>, signal: AbortSignal) =>
  $fetch<T>(`${STUDY_API}/stats${path}`, { query, signal });

/** Of a deck, or of all of them when it is `null`. */
const of = (deck: number | null) => ({ deck: deck ?? undefined, timeZone: deviceTimeZone() });

export const studyStatsApi = {
  stats: (days: StatsRange, deck: number | null, signal: AbortSignal) =>
    ask<StudyStats>('', { days, ...of(deck) }, signal),
  cards: (deck: number | null, signal: AbortSignal) => ask<CardStats>('/cards', of(deck), signal),
  history: (deck: number | null, signal: AbortSignal) => ask<StudyHistory>('/history', of(deck), signal),
  known: (days: StatsRange, deck: number | null, signal: AbortSignal) =>
    ask<WordsKnown>('/known', { days, ...of(deck) }, signal),
  calendar: (signal: AbortSignal) => ask<StudyCalendar>('/calendar', of(null), signal),
  /** The latest answers; `before` is the last one already shown. */
  answers: (before: string | undefined, locale: 'en' | 'es', deck: number | null, signal: AbortSignal) =>
    ask<AnswerPage>('/answers', { before, locale, limit: before ? 40 : 10, ...of(deck) }, signal),
};

/** The colour and the name of what a card can be, and of what was answered to it. */
export const KINDS: Record<CardCount, { colour: string; name: string }> = {
  new: { colour: 'var(--study-new)', name: 'study.cards.filter.new' },
  learning: { colour: 'var(--study-learn)', name: 'study.cards.filter.learning' },
  relearning: { colour: 'var(--study-relearn)', name: 'study.stats.relearning' },
  young: { colour: 'var(--study-young)', name: 'study.cards.filter.young' },
  mature: { colour: 'var(--study-mature)', name: 'study.cards.filter.mature' },
  known: { colour: 'var(--study-known)', name: 'study.cards.filter.known' },
  paused: { colour: 'var(--study-paused)', name: 'study.cards.filter.paused' },
  buried: { colour: 'var(--study-buried)', name: 'study.stats.buried' },
};

/** The top of an axis that starts at zero: a round number whose half is a whole one. */
export function axisTop(values: readonly number[]): number {
  const highest = Math.max(1, ...values);
  const size = 10 ** Math.max(0, Math.ceil(Math.log10(highest)) - 1);
  const tops = [1.5, 2, 3, 4, 5, 6, 8, 10].map((step) => step * size);
  return tops.find((top) => top >= highest && top % 2 === 0) ?? 10 * size;
}

/** A number for the side of a chart: 1,500, or 15K where they are high. */
export const sideText = (value: number, top: number, locale: string): string =>
  new Intl.NumberFormat(locale, top < 10_000 ? {} : { notation: 'compact' }).format(value);

/** A bar of a chart over days: the ones that it is for, and how many cards. */
export interface DayBar {
  from: number;
  to: number;
  cards: number;
}

/** `count` bars of `span` days, from the day `first` on. */
export function dayBars(spread: Spread, first: number, { span, points }: { span: number; points: number }): DayBar[] {
  const bars = Array.from({ length: points }, (_, i) => {
    const from = first + i * span;
    return { from, to: from + span - 1, cards: 0 };
  });
  for (const [day, cards] of spread) {
    const bar = bars[Math.floor((day - first) / span)];
    if (bar) bar.cards += cards;
  }
  return bars;
}

export const cardsIn = (spread: Spread): number => spread.reduce((sum, [, cards]) => sum + cards, 0);

/** Where this share of the cards is reached, going from the lowest number up: at the half, their median. */
export function reaches(spread: Spread, share: number): number {
  const enough = cardsIn(spread) * share;
  let before = 0;
  for (const [value, cards] of spread) {
    before += cards;
    if (before >= enough) return value;
  }
  return 0;
}

/** A length of time in words: "11.7 hours", "5 weeks", "2.4 years". */
export const lengthText = (
  value: number,
  unit: 'minute' | 'hour' | 'day' | 'week' | 'month' | 'year',
  locale: string,
): string =>
  new Intl.NumberFormat(locale, { style: 'unit', unit, unitDisplay: 'long', maximumFractionDigits: 1 }).format(value);

const MONTH = 30.4;
const YEAR = 365;
/** Some days, in the unit that says them best. */
const inUnits = (days: number): [value: number, unit: 'day' | 'month' | 'year'] =>
  days < 30 ? [days, 'day'] : days < 360 ? [days / MONTH, 'month'] : [days / YEAR, 'year'];

/** Some days as they are told: "12 days", "1.7 months", "2 years". */
export const daysText = (days: number, locale: string): string => lengthText(...inUnits(days), locale);
/** The same, as something that was then or will be: "3 months ago", "in 1 year". */
export function agoText(days: number, locale: string): string {
  const [value, unit] = inUnits(Math.abs(days));
  return new Intl.RelativeTimeFormat(locale).format(Math.sign(days) * (Math.round(value * 10) / 10), unit);
}
/** From one number of days to another: "4 – 6 days", "5 – 5.9 months". */
export function spanText(from: number, to: number, locale: string): string {
  if (from === to) return lengthText(from, 'day', locale);
  const days = to - from + 1;
  const [size, unit] = days < 28 ? [1, 'day'] : days < 91 ? [MONTH, 'month'] : [YEAR, 'year'];
  return new Intl.NumberFormat(locale, {
    style: 'unit',
    unit: String(unit),
    unitDisplay: 'long',
    maximumFractionDigits: 1,
  }).formatRange(from / Number(size), to / Number(size));
}

/** The first of January 1970 was a Thursday, and the weeks here begin on Monday. */
export const mondayOf = (day: number): number => day - ((day + 3) % 7);
const dateOf = (day: number) => new Date(day * 86_400_000);
export const yearOf = (day: number): number => dateOf(day).getUTCFullYear();
/** The study day of the first of January of a year. */
export const newYear = (year: number): number => Date.UTC(year, 0, 1) / 86_400_000;

/** Names for study days in the page's language. They are days of a calendar, not moments, so they are read as UTC. */
export function dayNames(locale: string) {
  const format = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(locale, { ...options, timeZone: 'UTC' });
  const long = format({ weekday: 'long', day: 'numeric', month: 'long' });
  const short = format({ day: 'numeric', month: 'short' });
  const dated = format({ day: 'numeric', month: 'short', year: 'numeric' });
  const month = format({ month: 'short' });
  /** What this language puts between two dates. */
  const dash =
    short.formatRangeToParts(dateOf(0), dateOf(40)).find(({ source }) => source === 'shared')?.value ?? ' – ';
  return {
    /** Monday, December 21 */
    long: (day: number) => long.format(dateOf(day)),
    /** Dec 21, or Dec 15 – 21, with the year when it is far from today */
    span: (first: number, last: number, today: number) => {
      const isNear = Math.max(Math.abs(first - today), Math.abs(last - today)) < 300;
      const names = isNear ? short : dated;
      const [from, to] = [dateOf(first), dateOf(last)];
      if (first === last) return names.format(from);
      // From December to January it would say both years.
      if (isNear && yearOf(first) !== yearOf(last)) return `${short.format(from)}${dash}${short.format(to)}`;
      return names.formatRange(from, to);
    },
    /** Dec */
    month: (day: number) => month.format(dateOf(day)),
  };
}
