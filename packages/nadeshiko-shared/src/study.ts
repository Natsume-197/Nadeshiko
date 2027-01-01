/**
 * How a study card moves from one review to the next. The browser uses it to show the next date before the server
 * answers, and to keep going without a connection; the API uses it to decide. Same code, same answer.
 *
 * A card is a cache of its reviews: `replayReviews` rebuilds it from them, which is how undo, a change of settings
 * and an import all work.
 */
import {
  daysUntil,
  type FsrsVersion,
  intervalAfter,
  type Memory,
  learnsWithinDay,
  memoryFromInterval,
  nextMemory,
  type Rating,
  recallAfter,
  usualWeights,
  versionOf,
} from './fsrs';
import { DEFAULT_DAY_START_HOUR, studyDayOf, studyDayStart, studyWeekday, DAY_MS } from './studyDay';

import { isKanaUnit, kanaPairOf, kanaPairTarget } from './studyKana';

export { writingCue } from './studyWriting';

export type StudyRating = Rating;
export type StudyState = 'new' | 'learning' | 'review' | 'relearning';
/** What the card asks: to read a word, or to write a character. One that came from another app and is of no word asks what
 * its own note says. */
export type StudyKind = 'reading' | KanjiSkill | 'card';

export type KanjiSkill = 'writing' | 'recognition';

/** The existing queue, source de-duplication and offline plans all use integer targets.
 * Reserve two negative ids per Unicode scalar so neither skill can collide with a word
 * or depend on an example's spelling. Public keys always carry the literal character. */
export function kanjiTarget(character: string, skill: KanjiSkill): number {
  if (Array.from(character).length > 1) {
    const pair = kanaPairTarget(character, skill);
    if (pair === null) throw new Error('Not a kana pair');
    return pair;
  }
  const point = character.codePointAt(0);
  if (point === undefined) throw new Error('Missing kanji');
  return -2 * point - (skill === 'recognition' ? 1 : 0);
}
/** The kanji or kana that a target asks for: a pair of kana (きゃ) has its own range. */
export const targetCharacter = (id: number): string => kanaPairOf(id) ?? String.fromCodePoint(Math.floor(-id / 2));
export const targetSkill = (id: number): KanjiSkill => (id % 2 === 0 ? 'writing' : 'recognition');
/** Whether a target asks for hiragana or katakana rather than a kanji. */
export const isKanaTarget = (id: number): boolean => isCharacterTarget(id) && isKanaUnit(targetCharacter(id));

/** Below every kanji and pair of kana there are. */
const LAST_CHARACTER = -(2 ** 24);
const NOTE_TARGETS = 2 ** 31 - 1 + LAST_CHARACTER;
/** The target of a card that is of no word, by the number that its note has in the other app. All those of a note share it,
 * as two readings of a word do, so that they never meet in a hand. Two notes can share it too, and nothing comes of it. */
export const noteTarget = (note: number): number => LAST_CHARACTER - 1 - (note % NOTE_TARGETS);
export const isNoteTarget = (id: number): boolean => id < LAST_CHARACTER;
/** Whether a target asks for a kanji or a kana, and not for a word or what a note says. */
export const isCharacterTarget = (id: number): boolean => id < 0 && !isNoteTarget(id);
/** What such a card has in the place of a reading: its note, and which one of it is. */
export const noteCard = (note: number, ord: number): string => `${note.toString(36)}.${ord + 1}`;
/** A note that the other app numbers in its own way, or not at all, has no card of its own here. */
export const isNoteNumber = (note: number): boolean => Number.isSafeInteger(note) && note > 0;

/** What "Didn't know" and "Knew it" count as. */
export const RATING_FAILED = 1;
export const RATING_KNEW = 3;

/** Days of interval from which a word counts as known, the threshold Anki imports already use. */
export const KNOWN_INTERVAL_DAYS = 21;
/** With nothing else left, a card still inside its learning steps is shown this long before its time, unless the reader
 * chose another wait. */
export const DEFAULT_LEARN_AHEAD_MINUTES = 20;
export const LEARN_AHEAD_MS = DEFAULT_LEARN_AHEAD_MINUTES * 60_000;
/** Failures after which a word gets extra help, unless the reader chose another number, and how many more until it gets
 * it again. */
export const STRUGGLING_LAPSES = 6;
const STRUGGLING_AGAIN = 3;

export const DEFAULT_RETENTION = 0.9;
export const MIN_RETENTION = 0.7;
export const MAX_RETENTION = 0.97;
export const DEFAULT_NEW_PER_DAY = 10;
/** The design of the cards of whoever has chosen none: one of those of the Anki community. */
export const DEFAULT_TEMPLATE = 'senren';
export const MAX_NEW_PER_DAY = 200;
export const DEFAULT_STEPS: readonly number[] = [10];
export const MAX_INTERVAL_DAYS = 36_500;
/** The FSRS of a reader who has not chosen one. */
export const DEFAULT_FSRS: FsrsVersion = 7;
/** Longest a single answer counts for, so a card left open does not distort the time spent. */
export const MAX_ANSWER_MS = 60_000;
/** Reviews one request may carry; an offline day is sent in several. */
export const REVIEW_BATCH_SIZE = 100;
/** Cards one session request returns. */
export const SESSION_BATCH_SIZE = 12;

export interface StudySchedule {
  state: StudyState;
  /** The learning step the card waits on; 0 outside learning. */
  step: number;
  /** Days until recall falls to 90%. */
  stability: number | null;
  difficulty: number | null;
  /** What FSRS-7 keeps besides. */
  traces?: Memory['traces'];
  dueAt: number;
  lastReviewAt: number | null;
  /** Days given by the last review; 0 while learning. */
  intervalDays: number;
  reps: number;
  lapses: number;
}

/** What is left of a session, in the three numbers of Anki. */
export interface CardsLeft {
  fresh: number;
  learning: number;
  reviews: number;
}

/** Which of the three a card is. */
export const kindOfCard = ({ state }: Pick<StudySchedule, 'state'>): keyof CardsLeft =>
  state === 'new' ? 'fresh' : state === 'review' ? 'reviews' : 'learning';

export function countCards(schedules: Iterable<Pick<StudySchedule, 'state'>>): CardsLeft {
  const left: CardsLeft = { fresh: 0, learning: 0, reviews: 0 };
  for (const schedule of schedules) left[kindOfCard(schedule)] += 1;
  return left;
}

/** Texts of a reader's own (`services/study/texts.ts`), which arrive a stretch at a time. */
export const STUDY_TEXT_LIMITS = {
  name: 120,
  /** Of one stretch. */
  sentences: 400,
  characters: 20_000,
  sentence: 500,
  /** Sentences of a whole text: a long novel. */
  total: 40_000,
} as const;

export interface StudyRules {
  weights: readonly number[];
  retention: number;
  /** Minutes until a failed or new card returns, before it gets days. */
  learningSteps: readonly number[];
  relearningSteps: readonly number[];
  maxIntervalDays: number;
  timeZone: string;
  dayStartHour: number;
  /** How much of a normal day the reader wants on each weekday, Sunday first: 0 rest, 0.5 light, 1 normal. */
  weekdayLoad?: readonly number[];
  /** A deck of the reader's Anki, whose cards get the days that Anki would give them. */
  asAnki?: boolean;
  /** A card failed this many times in a day waits for the next one. */
  failsToday?: number;
}

export const DEFAULT_RULES: StudyRules = {
  weights: usualWeights(DEFAULT_FSRS),
  retention: DEFAULT_RETENTION,
  learningSteps: DEFAULT_STEPS,
  relearningSteps: DEFAULT_STEPS,
  maxIntervalDays: MAX_INTERVAL_DAYS,
  timeZone: 'UTC',
  dayStartHour: DEFAULT_DAY_START_HOUR,
};

export interface StudyReview {
  rating: StudyRating;
  reviewedAt: number;
  /** What the review gave at the time, written as Anki does: days when positive, seconds when negative. */
  interval?: number;
}

/** How many reviews already wait on a study day, to move a card to a quieter one nearby. */
export type DayLoad = (day: number) => number;

export function newSchedule(dueAt = 0): StudySchedule {
  return {
    state: 'new',
    step: 0,
    stability: null,
    difficulty: null,
    dueAt,
    lastReviewAt: null,
    intervalDays: 0,
    reps: 0,
    lapses: 0,
  };
}

/** Anki's usual ease, for a learned card that comes without its reviews. */
const USUAL_EASE = 2.5;

/** A card that arrives already learned: last seen at `at`, with that many days of interval. */
export function learnedSchedule(intervalDays: number, at: number, rules: StudyRules): StudySchedule {
  // Not today's retention: the memory this interval speaks of must not change when the reader picks another one.
  const memory = memoryFromInterval(rules.weights, intervalDays, USUAL_EASE, DEFAULT_RETENTION);
  return {
    ...newSchedule(),
    ...memory,
    state: 'review',
    lastReviewAt: at,
    intervalDays,
    dueAt: studyDayStart(
      studyDayOf(at, rules.timeZone, rules.dayStartHour) + intervalDays,
      rules.timeZone,
      rules.dayStartHour,
    ),
  };
}

/** Days between two reviews as the reader's FSRS counts them: from one study day to another, or for FSRS-7 the time that
 * has really gone by. */
export function elapsedBetween(from: number, to: number, { weights, timeZone, dayStartHour }: StudyRules): number {
  if (versionOf(weights) === 7) return Math.max(0, (to - from) / DAY_MS);
  return Math.max(0, studyDayOf(to, timeZone, dayStartHour) - studyDayOf(from, timeZone, dayStartHour));
}

/** What is known of a card's memory, null while it is new. */
const memoryOf = ({ stability, difficulty, traces }: StudySchedule): Memory | null =>
  stability === null || difficulty === null ? null : { stability, difficulty, traces };

/** Chance (0 to 1) of knowing a card so many days after its last review. Null for a new one. */
export function recallOf(card: StudySchedule, days: number, { weights }: StudyRules): number | null {
  const memory = memoryOf(card);
  return memory && recallAfter(weights, memory, days);
}

/** A word and reading or a single character has one card per skill, regardless of source. */
export function studyCardKey(wordId: number, reading: string, kind: StudyKind = 'reading'): string {
  if (isNoteTarget(wordId)) return `note:${reading}`;
  if (wordId < 0) return `${isKanaTarget(wordId) ? 'kana' : 'kanji'}:${targetCharacter(wordId)}:${targetSkill(wordId)}`;
  return `${wordId}:${reading}:${kind}`;
}

export function parseStudyCardKey(key: unknown): { wordId: number; reading: string; kind: StudyKind } | null {
  if (typeof key !== 'string') return null;
  const [, character, skill] = /^kanji:([\p{Unified_Ideograph}々〇]):(writing|recognition)$/u.exec(key) ?? [];
  if (character && (skill === 'writing' || skill === 'recognition')) {
    return { wordId: kanjiTarget(character, skill), reading: character, kind: skill };
  }
  const [, unit, kanaSkill] = /^kana:([ぁ-ゖァ-ヺー]{1,2}):(writing|recognition)$/u.exec(key) ?? [];
  if (unit && isKanaUnit(unit) && (kanaSkill === 'writing' || kanaSkill === 'recognition')) {
    return { wordId: kanjiTarget(unit, kanaSkill), reading: unit, kind: kanaSkill };
  }
  const [, card, note = ''] = /^note:(([1-9a-z][\da-z]{0,10})\.[1-9]\d{0,3})$/.exec(key) ?? [];
  if (card) {
    const number = Number.parseInt(note, 36);
    return isNoteNumber(number) ? { wordId: noteTarget(number), reading: card, kind: 'card' } : null;
  }
  const match = /^(\d{1,10}):([^:\p{Cc}]{1,80}):(reading|writing)$/u.exec(key);
  if (!match) return null;
  const wordId = Number(match[1]);
  return wordId > 0 && wordId <= 2_147_483_647
    ? { wordId, reading: match[2] as string, kind: match[3] as StudyKind }
    : null;
}

export function isStudyRating(value: unknown): value is StudyRating {
  return value === 1 || value === 2 || value === 3 || value === 4;
}

/** 0 to 1, always the same for one card and review count, so preview, answer and replay agree. */
function steadyRandom(seed: string, reps: number): number {
  let hash = 2_166_136_261 ^ reps;
  for (let i = 0; i < seed.length; i++) hash = Math.imul(hash ^ seed.charCodeAt(i), 16_777_619);
  hash = Math.imul(hash ^ (hash >>> 15), hash | 1);
  hash ^= hash + Math.imul(hash ^ (hash >>> 7), hash | 61);
  return ((hash ^ (hash >>> 14)) >>> 0) / 4_294_967_296;
}

/** The days an interval may land on: about 5% either way once it is long, nothing under three days. */
export function intervalRange(days: number, min: number, max: number): [number, number] {
  let spread = 0;
  if (days >= 2.5) {
    spread = 1 + 0.15 * (Math.min(days, 7) - 2.5);
    if (days > 7) spread += 0.1 * (Math.min(days, 20) - 7);
    if (days > 20) spread += 0.05 * (days - 20);
  }
  const lower = Math.min(max, Math.max(min, Math.round(days - spread)));
  const upper = Math.min(max, Math.max(lower, Math.round(days + spread)));
  return [lower, lower === upper && upper > 2 && upper < max ? upper + 1 : upper];
}

interface Placement {
  today: number;
  random: number;
  /** 0 to 1 and the card's own: whether it is one of those a light day takes. */
  coin: number;
  rules: StudyRules;
  load?: DayLoad;
}

const placementOf = (today: number, reps: number, { rules, seed, load }: ReviewContext): Placement => ({
  today,
  random: steadyRandom(seed, reps),
  coin: steadyRandom(`${seed}:light`, reps),
  rules,
  load,
});

/** How much of the reader's fullest day they want on a study day, 0 to 1. */
function shareOf(day: number, { weekdayLoad }: StudyRules): number {
  return weekdayLoad ? (weekdayLoad[studyWeekday(day)] ?? 1) / (Math.max(...weekdayLoad) || 1) : 1;
}

/** Whether a day takes this card: a rest day none, and a light one its share of them, always the same ones, so that
 * working the dates out again changes nothing. */
const takes = (day: number, { rules, coin }: Placement): boolean => shareOf(day, rules) > coin;

/** Whole days for an ideal interval: spread out, or on the quietest day in range when the load is known. On a day that
 * does not take the card only when the range has no other. */
function placeInterval(ideal: number, floor: number, place: Placement): number {
  const { today, random, rules, load } = place;
  const max = rules.maxIntervalDays;
  const min = Math.min(max, Math.max(1, floor));
  const [lower, upper] = intervalRange(Math.min(max, Math.max(min, ideal)), min, max);
  const steady = lower + Math.floor(random * (upper - lower + 1));
  if (!load && !rules.weekdayLoad) return steady;

  let best = steady;
  let bestCost = Number.POSITIVE_INFINITY;
  for (let days = lower; days <= upper; days++) {
    if (!takes(today + days, place)) continue;
    const busy = load ? (load(today + days) + 1) / shareOf(today + days, rules) : 0;
    const cost = busy + Math.abs(days - steady) * 0.01;
    if (cost < bestCost) {
      best = days;
      bestCost = cost;
    }
  }
  return best;
}

/** A week has room for six days in a row that do not take a card. */
const LONGEST_REST = 7;

/** `days`, or the closest ones on a day that takes the card; of two as close, the quieter. Under `floor` only when the
 * longest interval leaves no other. */
function offRestDays(days: number, floor: number, place: Placement): number {
  const { today, rules, load } = place;
  for (const least of [floor, 1]) {
    for (let away = 0; away < LONGEST_REST; away++) {
      const [first, second] = [days - away, days + away].filter(
        (at) => at >= least && at <= rules.maxIntervalDays && takes(today + at, place),
      );
      if (first === undefined) continue;
      return second !== undefined && (load?.(today + second) ?? 0) < (load?.(today + first) ?? 0) ? second : first;
    }
  }
  return days;
}

/** The fewest days for a card that had `days` and is remembered: a review never shortens its interval, unless the model
 * itself asks for a shorter one. */
function growthFloor(days: number, ideal: number, max: number): number {
  if (days < 1) return 1;
  if (Math.round(ideal) > days) return days + 1;
  return days <= intervalRange(ideal, 1, max)[1] ? days : 1;
}

const DAY_MINUTES = DAY_MS / 60_000;

/** The wait after "Hard" on a step: the step again. On the first one, halfway to the second, or half as long again with
 * a single one, a day more at most. In whole days once it is over a day, so that the hour of the answer changes nothing. */
function hardMinutes(steps: readonly number[], current: number): number {
  const here = steps[current] as number;
  if (current > 0) return here;
  const next = steps[1];
  const minutes = next === undefined ? Math.min(here * 1.5, here + DAY_MINUTES) : (here + next) / 2;
  return minutes > DAY_MINUTES ? Math.round(minutes / DAY_MINUTES) * DAY_MINUTES : minutes;
}

export interface ReviewContext {
  rules: StudyRules;
  /** The card's key: keeps its random spread steady. */
  seed: string;
  load?: DayLoad;
  /** Times the card was failed on the day of the answer, before it. */
  failed?: number;
  /** Its days are known, and nobody has to work them out. */
  undated?: boolean;
}

/** The card after an answer. The input is not changed. */
export function applyReview(
  card: StudySchedule,
  rating: StudyRating,
  reviewedAt: number,
  { rules, seed, load, failed = 0, undated }: ReviewContext,
): StudySchedule {
  const { weights, retention, timeZone, dayStartHour } = rules;
  // Reviews from two devices can carry clocks a little apart.
  const at = Math.max(reviewedAt, card.lastReviewAt ?? 0);
  const today = studyDayOf(at, timeZone, dayStartHour);
  const elapsed = card.lastReviewAt === null ? 0 : elapsedBetween(card.lastReviewAt, at, rules);
  const memory = memoryOf(card);

  const base: StudySchedule = {
    ...card,
    ...nextMemory(weights, memory, elapsed, rating),
    lastReviewAt: at,
    reps: card.reps + 1,
  };

  const wasReview = card.state === 'review';
  const relearning = wasReview || card.state === 'relearning';
  const steps = relearning ? rules.relearningSteps : rules.learningSteps;
  const lapses = wasReview && rating === 1 ? card.lapses + 1 : card.lapses;

  const wait = (step: number, minutes: number): StudySchedule => ({
    ...base,
    state: relearning ? 'relearning' : 'learning',
    step,
    dueAt: at + minutes * 60_000,
    intervalDays: 0,
    lapses,
  });

  const learning = !wasReview;
  if (steps.length > 0) {
    const current = Math.min(card.step, steps.length - 1);
    if (rating === 1) {
      const again = wait(0, steps[0] as number);
      if (!rules.failsToday || failed + 1 < rules.failsToday) return again;
      return { ...again, dueAt: Math.max(again.dueAt, studyDayStart(today + 1, timeZone, dayStartHour)) };
    }
    if (learning && rating === 2) return wait(current, hardMinutes(steps, current));
    if (learning && rating === 3 && current + 1 < steps.length) {
      return wait(current + 1, steps[current + 1] as number);
    }
  }

  const idealFor = (grade: number) => intervalAfter(weights, memory, elapsed, grade as StudyRating, retention);
  // In Anki, a card without steps that is too weak to last half a day comes back within hours.
  const canBeHours = rules.asAnki && steps.length === 0 && rating < (learning ? 4 : 2) && learnsWithinDay(weights);
  if (canBeHours && idealFor(rating) < 0.5) return wait(0, idealFor(rating) * 24 * 60);
  if (undated) return { ...base, state: 'review', step: 0, lapses };

  const inDays = (days: number): StudySchedule => ({
    ...base,
    state: 'review',
    step: 0,
    dueAt: studyDayStart(today + days, timeZone, dayStartHour),
    intervalDays: days,
    lapses,
  });
  // Nor does Anki spread the ones that fail.
  if (rules.asAnki && wasReview && rating === 1) {
    return inDays(Math.min(rules.maxIntervalDays, Math.max(1, Math.round(idealFor(1)))));
  }

  // Days from here on. Each button gives at least a day more than the one below it; only then is the chosen one taken
  // off a rest day, because a button that is moved would push the ones above it further. Out of its steps, a card has
  // no use for "Hard": there it gives minutes.
  const place = placementOf(today, card.reps, { rules, seed, load });
  const growing = (ideal: number) => (wasReview ? growthFloor(card.intervalDays, ideal, rules.maxIntervalDays) : 1);
  /** As in Anki, a card that leaves its steps is spread around whole days. */
  const spreadFrom = (ideal: number, grade: number) => (learning && grade === rating ? Math.round(ideal) : ideal);
  const lowest = learning ? Math.min(rating, 3) : Math.min(rating, 2);
  let ideal = idealFor(lowest);
  let floor = rating === 1 ? 1 : growing(ideal);
  let days = placeInterval(spreadFrom(ideal, lowest), floor, place);
  for (let grade = lowest + 1; grade <= rating; grade++) {
    ideal = idealFor(grade);
    floor = Math.max(growing(ideal), days + 1);
    days = placeInterval(spreadFrom(ideal, grade), floor, place);
  }
  // Anki leaves a card on a rest day when its range has no other.
  return inDays(rules.asAnki ? days : offRestDays(days, floor, place));
}

/** What each button would do now. */
export function previewReviews(
  card: StudySchedule,
  now: number,
  context: ReviewContext,
): Record<StudyRating, StudySchedule> {
  return {
    1: applyReview(card, 1, now, context),
    2: applyReview(card, 2, now, context),
    3: applyReview(card, 3, now, context),
    4: applyReview(card, 4, now, context),
  };
}

/** The answer that gave a card the interval it has. */
export interface LastAnswer {
  rating: StudyRating;
  /** Days the card had until then, 0 while it was being learned. */
  before: number;
}

/**
 * The days today's settings would give a card at its last review, for a reader who wants a change to reach the cards
 * they already have. The interval it has stays while the settings allow it, so changing nothing moves nothing.
 */
export function intervalUnder(card: StudySchedule, { rating, before }: LastAnswer, context: ReviewContext): number {
  const memory = memoryOf(card);
  if (card.state !== 'review' || !memory || card.lastReviewAt === null) return card.intervalDays;
  const { rules } = context;
  const max = rules.maxIntervalDays;
  const exact = daysUntil(rules.weights, memory, rules.retention);
  // Around whole days for one that came out of its steps.
  const ideal = before > 0 ? exact : Math.round(exact);
  const reviewed = studyDayOf(card.lastReviewAt, rules.timeZone, rules.dayStartHour);
  const place = placementOf(reviewed, card.reps - 1, context);
  const rangeOf = (days: number) => intervalRange(Math.min(max, Math.max(1, days)), 1, max);
  let [lower] = rangeOf(ideal);
  let [, upper] = rangeOf(Math.max(ideal, growthFloor(before, exact, max)));
  // Each button below it pushed it a day further, at least. How much is not known, because the memory the card had is
  // not: up to a whole range when they come to almost the same, as they do for an interval that hardly grows, and as
  // "Good" and "Easy" can at any time.
  const isHeld = before + 1 > lower * 0.7;
  for (let below = before > 0 ? 2 : 3; below < rating; below++) {
    upper = isHeld || below === 3 ? rangeOf(upper + 1)[1] : upper + 1;
  }
  // From a day that does not take the card, the answer went to the closest one that does.
  for (let i = 1; i < LONGEST_REST && !takes(reviewed + lower, place); i++) lower -= 1;
  for (let i = 1; i < LONGEST_REST && !takes(reviewed + upper, place); i++) upper += 1;
  const fits = card.intervalDays >= lower && card.intervalDays <= upper;
  if (fits && takes(reviewed + card.intervalDays, place)) return card.intervalDays;
  return offRestDays(placeInterval(ideal, 1, place), 1, place);
}

/** What a review gave, to keep in its history: days when positive, seconds when negative. */
export function givenInterval(card: StudySchedule): number {
  if (card.state === 'review') return card.intervalDays;
  return card.lastReviewAt === null ? 0 : -Math.max(1, Math.round((card.dueAt - card.lastReviewAt) / 1000));
}

/** `card` with the interval a past review really gave, whatever today's settings or load would say. */
function withGivenInterval(card: StudySchedule, interval: number, rules: StudyRules): StudySchedule {
  const at = card.lastReviewAt ?? 0;
  if (interval > 0) {
    const day = studyDayOf(at, rules.timeZone, rules.dayStartHour) + interval;
    const dueAt = studyDayStart(day, rules.timeZone, rules.dayStartHour);
    return { ...card, state: 'review', step: 0, intervalDays: interval, dueAt };
  }
  const state = card.state === 'review' ? (card.lapses > 0 ? 'relearning' : 'learning') : card.state;
  return { ...card, state, intervalDays: 0, dueAt: at - interval * 1000 };
}

/** The card after a review of its history, on the date that review gave when it says so. */
export function replayReview(card: StudySchedule, review: StudyReview, context: ReviewContext): StudySchedule {
  const { rating, reviewedAt, interval } = review;
  if (!interval) return applyReview(card, rating, reviewedAt, context);
  return withGivenInterval(
    applyReview(card, rating, reviewedAt, { ...context, undated: true }),
    interval,
    context.rules,
  );
}

/** The card its reviews add up to, oldest first. `base` is where a card imported without its reviews starts. */
export function replayReviews(
  reviews: readonly StudyReview[],
  context: ReviewContext,
  base: StudySchedule = newSchedule(),
): StudySchedule {
  return [...reviews]
    .sort((a, b) => a.reviewedAt - b.reviewedAt)
    .reduce((card, review) => replayReview(card, review, context), base);
}

/** New words spread evenly among the reviews, instead of all at one end. */
export function interleave<T>(reviews: readonly T[], fresh: readonly T[]): T[] {
  const total = reviews.length + fresh.length;
  const out: T[] = [];
  let used = 0;
  for (let i = 0; i < total; i++) {
    const turn = used < fresh.length && ((used + 0.5) * total) / fresh.length <= i + 0.5;
    if (turn || i - used >= reviews.length) out.push(fresh[used++] as T);
    else out.push(reviews[i - used] as T);
  }
  return out;
}

/** Where new words go among the reviews of a day: spread through them, before them or after them. */
export type NewWordsPlace = 'mixed' | 'first' | 'last';

/** The cards of a session in their order. A word that is being learned keeps its place at the front: its minutes run. */
export function dealCards<T extends { schedule: Pick<StudySchedule, 'state'> }>(
  due: readonly T[],
  fresh: readonly T[],
  place: NewWordsPlace,
): T[] {
  if (place === 'mixed') return interleave(due, fresh);
  if (place === 'last') return [...due, ...fresh];
  const learning = due.filter((card) => kindOfCard(card.schedule) === 'learning');
  const reviews = due.filter((card) => kindOfCard(card.schedule) !== 'learning');
  return [...learning, ...fresh, ...reviews];
}

/** Whether a word failed for the time that brings help: with 6, the sixth, the ninth, the twelfth… 0 never brings it. */
export function isSlipping(lapses: number, from: number = STRUGGLING_LAPSES): boolean {
  return from > 0 && lapses >= from && (lapses - from) % STRUGGLING_AGAIN === 0;
}

/** What the word's state says about the reader's vocabulary: null for a card never reviewed. */
export function vocabularyStateOf(card: Pick<StudySchedule, 'state' | 'intervalDays'>): 'known' | 'learning' | null {
  if (card.state === 'new') return null;
  return card.state === 'review' && card.intervalDays >= KNOWN_INTERVAL_DAYS ? 'known' : 'learning';
}

/** Whether each answer to a word learned before takes a place of the day, so one that fails takes another when it comes
 * back. Otherwise each word takes one. The pace of a catch-up is so many words a day: that is how it knows when it ends. */
export const countsEachAnswer = (options: {
  maxReviews: number;
  countFails: boolean;
  catchUp: { perDay: number } | null;
}): boolean => options.countFails && options.maxReviews > 0 && options.catchUp === null;

/** What a session started now would show, on the start page and in the daily reminder. Words still in their learning
 * minutes count only if it would give them. */
export function waitingNow(
  { counts, nextDueAt }: { counts: { due: number; later: number; newLeft: number }; nextDueAt: number | null },
  now: number,
  learnAheadMs: number = LEARN_AHEAD_MS,
): number {
  const cards = counts.due + counts.newLeft;
  return cards > 0 || (nextDueAt !== null && nextDueAt <= now + learnAheadMs) ? cards + counts.later : 0;
}

/** Study days without the offer of a calm pace once the reader asked for everything, or has caught up. */
const QUIET_DAYS = 7;

/** Whether to meet the reader with a calm pace instead of all that waits. */
export function offersCatchUp(
  { behind, day }: { behind: { waiting: number } | null; day: number },
  { options: { everything, caughtUp } }: { options: { everything: number | null; caughtUp: number | null } },
): boolean {
  return behind !== null && day - Math.max(everything ?? 0, caughtUp ?? 0) >= QUIET_DAYS;
}
