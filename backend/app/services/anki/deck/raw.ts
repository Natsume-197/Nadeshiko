import {
  type AnkiCardNeed,
  type AnkiCardSounds,
  type AnkiDeckRow,
  SITE_FONT_AWESOME,
} from '@brigadasos/nadeshiko-shared/ankiDeck';
import { ankiSettings, easyDaysOf } from '@brigadasos/nadeshiko-shared/ankiCards';
import { fsrs6FromInterval, FSRS6_DEFAULT_WEIGHTS } from '@brigadasos/nadeshiko-shared/fsrs6';
import {
  DEFAULT_RETENTION,
  MAX_INTERVAL_DAYS,
  newSchedule,
  type StudyRules,
  type StudySchedule,
} from '@brigadasos/nadeshiko-shared/study';
import { offsetAt, studyDayOf, studyDayStart, DAY_MS } from '@brigadasos/nadeshiko-shared/studyDay';
import { stateName } from '@app/services/study/cards';
import { recordOf } from '@brigadasos/nadeshiko-shared/records';

/** What the rows, the presets and the cards of an Anki mean here. The add-on sends them as they are there. */

/** What the preset of a deck decides. The clock is the same for all of them. */
export type PresetRules = Pick<
  StudyRules,
  'weights' | 'retention' | 'learningSteps' | 'relearningSteps' | 'maxIntervalDays' | 'weekdayLoad'
> & { autoplay: boolean };

const MAX_STEPS = 50;
/** Minutes. Anki takes steps of several days. */
const LONGEST_STEP = 365 * 1440;

const stepsOf = (raw: unknown): number[] =>
  (Array.isArray(raw) ? raw : [])
    .filter((step): step is number => typeof step === 'number' && step > 0 && step <= LONGEST_STEP)
    .slice(0, MAX_STEPS);

/** `own` is the retention that the deck has of its own, which Anki writes as a percentage. `balances`: that Anki looks for
 * a quiet day, and so sees to the easy ones. */
export function presetRules(preset: unknown, own: number | null, balances = true): PresetRules {
  const all = recordOf(preset);
  const weekdayLoad = balances ? easyDaysOf(all.easyDaysPercentages) : undefined;
  const { weights, retention } = ankiSettings(preset, { retention: own ? own / 100 : undefined }) ?? {};
  const longest = Number(recordOf(all.rev).maxIvl);
  return {
    weights: weights ?? FSRS6_DEFAULT_WEIGHTS,
    // What Anki itself allows.
    retention: Math.min(0.99, Math.max(0.7, retention ?? DEFAULT_RETENTION)),
    learningSteps: stepsOf(recordOf(all.new).delays),
    relearningSteps: stepsOf(recordOf(all.lapse).delays),
    maxIntervalDays: longest >= 1 ? Math.min(MAX_INTERVAL_DAYS, Math.floor(longest)) : MAX_INTERVAL_DAYS,
    ...(weekdayLoad && { weekdayLoad }),
    autoplay: all.autoplay !== false,
  };
}

/** How a deck shares its cards out among the days. */
export interface DayLimits {
  fresh: number;
  reviews: number;
  /** Whether new cards come even when the reviews take all of that. */
  newApart: boolean;
  /** Whether the cards of a note wait for different days. */
  buries: boolean;
}

/** What Anki writes for no limit at all. */
export const NO_LIMIT = 9_999;

/** `own` are the limits that the deck has instead of the ones of its preset. */
export function dayLimits(
  preset: unknown,
  own: { newLimit?: number | null; reviewLimit?: number | null },
  newApart: boolean,
): DayLimits {
  const [fresh, rev] = [recordOf(recordOf(preset).new), recordOf(recordOf(preset).rev)];
  const limitOf = (value: unknown) => (typeof value === 'number' && value >= 0 ? value : NO_LIMIT);
  return {
    fresh: limitOf(own.newLimit ?? fresh.perDay),
    reviews: limitOf(own.reviewLimit ?? rev.perDay),
    newApart,
    buries: rev.bury === true || fresh.bury === true,
  };
}

/** When each day of a collection begins. `today` is the number that the one which ends at `ends` has there. */
export function dayStarts(
  { today, ends }: { today: number; ends: number },
  zone: string,
  dayStartHour: number,
): (day: number) => number {
  const here = studyDayOf(ends - 1, zone, dayStartHour);
  return (day) => {
    // A broken card can be for any day.
    const from = Math.min(MAX_INTERVAL_DAYS, Math.max(-MAX_INTERVAL_DAYS, day - today));
    return studyDayStart(here + from, zone, dayStartHour);
  };
}

/** A `due` this big is a moment in seconds. A smaller one is a day of the collection. */
const IS_MOMENT = 1_000_000_000;
/** Anki's usual ease, for a card without a memory. */
const USUAL_EASE = 2.5;

/** Where a card is. `dayAt` says when a day of the collection begins. */
export function scheduleOf(row: AnkiDeckRow, rules: PresetRules, dayAt: (day: number) => number): StudySchedule {
  const [, , type, , due, interval, left, reps, lapses, lastReview, stability, difficulty] = row;
  const state = stateName(type);
  if (state === 'new') return { ...newSchedule(), reps, lapses };
  const dueAt = due > IS_MOMENT ? due * 1000 : dayAt(due);
  const days = Math.min(MAX_INTERVAL_DAYS, Math.max(1, interval));
  const steps = state === 'learning' ? rules.learningSteps : rules.relearningSteps;
  const fromInterval = () => fsrs6FromInterval(rules.weights, days, USUAL_EASE, DEFAULT_RETENTION);
  const memory =
    stability !== null && difficulty !== null
      ? { stability, difficulty }
      : state === 'learning'
        ? null
        : fromInterval();
  return {
    state,
    // `left` ends with the steps that the card still has.
    step: state === 'review' ? 0 : Math.max(0, Math.min(steps.length - 1, steps.length - (left % 1000))),
    stability: memory?.stability ?? null,
    difficulty: memory?.difficulty ?? null,
    dueAt,
    lastReviewAt: lastReview ? lastReview * 1000 : state === 'review' ? dueAt - days * DAY_MS : null,
    intervalDays: state === 'review' ? days : 0,
    reps,
    lapses,
  };
}

/** Clocks that are not whole hours from UTC. */
const BETWEEN_HOURS = [
  'Asia/Kolkata',
  'Asia/Kathmandu',
  'Asia/Yangon',
  'Asia/Kabul',
  'Asia/Tehran',
  'Australia/Adelaide',
  'Australia/Darwin',
  'America/St_Johns',
  'Australia/Eucla',
  'Pacific/Marquesas',
  'Pacific/Chatham',
  'Australia/Lord_Howe',
];

/** A time zone with the clock that the computer had at `at`: the reader's own one, if it did. */
export function zoneOf(own: string, offsetMinutes: number, at: number): string {
  const found = [own, ...BETWEEN_HOURS].find((zone) => offsetAt(at, zone) === offsetMinutes * 60_000);
  const hours = Math.round(offsetMinutes / 60);
  // These are written the other way round: `Etc/GMT-9` is the clock of Japan.
  return found ?? (hours === 0 ? 'UTC' : `Etc/GMT${hours > 0 ? '-' : '+'}${Math.abs(hours)}`);
}

/** Something brought from another site. Nothing here goes over the text more than once: it comes from outside. */
const REMOTE =
  /(?:\b(?:src|srcset|poster|data)\s{0,9}=|\burl\(|@import)\s{0,9}["']?\s{0,9}(?:https?:)?\/\/|<link\b[^<>]*\bhref\s{0,9}=\s{0,9}["']?\s{0,9}(?:https?:)?\/\//i;

/** Without its scripts, where MathJax looks for no formulas. */
const textOf = (html: string): string =>
  html
    .split(/<script\b/i)
    .map((part, index) => (index === 0 ? part : part.replace(/^[\s\S]*?(?:<\/script|$)/i, '')))
    .join('');

const hasPair = (html: string, open: string, close: string): boolean => {
  const at = html.indexOf(open);
  return at >= 0 && html.indexOf(close, at) >= 0;
};

/** What a card has that only works in Anki. */
export function needsOf(card: { front: string; back: string; sounds: AnkiCardSounds }, css: string): AnkiCardNeed[] {
  const hasFormula = (html: string) => hasPair(html, '\\(', '\\)') || hasPair(html, '\\[', '\\]');
  const needs: Record<AnkiCardNeed, boolean> = {
    typing: card.front.includes('[[type:'),
    speech: [...card.sounds.front, ...card.sounds.back].includes(null),
    math: [card.front, card.back].some((html) => hasFormula(textOf(html))),
    remote: [card.front, card.back, css].some((html) => REMOTE.test(html.replaceAll(SITE_FONT_AWESOME, ''))),
  };
  return (Object.keys(needs) as AnkiCardNeed[]).filter((need) => needs[need]);
}
