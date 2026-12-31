import {
  type FsrsVersion,
  type Memory,
  nextMemory,
  recallAfter,
  usualWeights,
  versionOf,
} from '@brigadasos/nadeshiko-shared/fsrs';
import {
  applyReview,
  DEFAULT_FSRS,
  DEFAULT_RULES,
  givenInterval,
  newSchedule,
  type StudyRating,
  type StudySchedule,
} from '@brigadasos/nadeshiko-shared/study';
import { studyDayOf } from '@brigadasos/nadeshiko-shared/studyDay';
import { saveSchedules, stateCode } from '@app/services/study/cards';
import type { History } from '@app/services/study/memoryFit';
import { DAY, MINUTE } from './studyFixtures';
import { TestDataSource } from './setup';
import { dice } from '../services/study/import/files';

export const TIME_ZONE = 'America/Bogota';
const RULES = { ...DEFAULT_RULES, timeZone: TIME_ZONE };

/** Somebody who knew some of the words before: those stay for a month, the others are gone within the hour, and each
 * review helps them less than most. */
const THEIRS: Record<number, number> = { 0: 0.02, 2: 30, 3: 45, 8: 0.8 };
export const OTHER_MEMORY = usualWeights(6).map((weight, i) => THEIRS[i] ?? weight);

interface SimulatedAnswer {
  card: number;
  at: number;
  /** Study days since the card's answer before. */
  days: number;
  /** The time since then, in days with their fraction. */
  elapsed: number;
  rating: StudyRating;
  interval: number;
  stateBefore: number;
}

export interface SimulatedReader {
  answers: SimulatedAnswer[];
  /** Where each card was left. */
  cards: StudySchedule[];
}

interface Person {
  answers: number;
  seed?: number;
  /** The weights their memory really follows. */
  mind?: readonly number[];
  /** For somebody who does not answer from memory: whether answer number `nth` is right. */
  knows?: (random: () => number, nth: number) => boolean;
  /** The FSRS that gives them their dates. */
  fsrs?: FsrsVersion;
}

/** Somebody who learns 12 words a day with the usual weights and answers every review on its day, from January 2025 on. */
export function simulateReader({
  answers,
  seed = 1,
  mind = usualWeights(6),
  knows,
  fsrs = DEFAULT_FSRS,
}: Person): SimulatedReader {
  const rules = { ...RULES, weights: usualWeights(fsrs) };
  const random = dice(seed);
  const cards: Array<{ schedule: StudySchedule; memory: Memory | null }> = [];
  const given: SimulatedAnswer[] = [];
  const start = Date.parse('2025-01-06T20:00:00-05:00');

  const answer = (card: number, at: number) => {
    const was = cards[card];
    if (!was) return;
    const last = was.schedule.lastReviewAt;
    const dayOf = (ms: number) => studyDayOf(ms, TIME_ZONE, RULES.dayStartHour);
    const days = last === null ? 0 : dayOf(at) - dayOf(last);
    const elapsed = last === null ? 0 : (at - last) / DAY;
    const chance = was.memory ? recallAfter(mind, was.memory, elapsed) : 0.6;
    const rating = (knows ? knows(random, given.length) : random() < chance) ? 3 : 1;
    const schedule = applyReview(was.schedule, rating, at, { rules, seed: `${card}` });
    cards[card] = { schedule, memory: nextMemory(mind, was.memory, versionOf(mind) === 7 ? elapsed : days, rating) };
    const interval = givenInterval(schedule);
    given.push({ card, at, days, elapsed, rating, interval, stateBefore: stateCode(was.schedule.state) });
  };

  for (let day = 0; given.length < answers; day++) {
    let clock = start + day * DAY;
    for (let i = 0; i < 12; i++) cards.push({ schedule: newSchedule(clock), memory: null });
    // What is forgotten comes back ten minutes later, until it is known.
    for (let round = 0; round < 20; round++) {
      for (const [card, { schedule }] of cards.entries()) {
        if (schedule.dueAt > clock || given.length >= answers) continue;
        clock += 5_000;
        answer(card, clock);
      }
      clock += 11 * MINUTE;
      if (!cards.some(({ schedule }) => schedule.state !== 'review' && schedule.dueAt <= clock)) break;
    }
  }
  return { answers: given, cards: cards.map(({ schedule }) => schedule) };
}

/** Their answers as the fit reads them, card by card. */
export function historiesOf(answers: readonly SimulatedAnswer[]): History[] {
  const histories = new Map<number, History>();
  for (const { card, at, days, elapsed, rating } of answers) {
    const history = histories.get(card);
    if (history) history.push({ at, days, elapsed, rating });
    else histories.set(card, [{ at, days, elapsed, rating }]);
  }
  return [...histories.values()];
}

/** How wrong these weights were, on average, about the answers from number `from` on. */
export function surpriseOf(weights: readonly number[], { answers }: SimulatedReader, from: number): number {
  const since = answers[from]?.at ?? 0;
  const surprises: number[] = [];
  for (const history of historiesOf(answers)) {
    let memory: Memory | null = null;
    for (const { at, days, elapsed, rating } of history) {
      const away = versionOf(weights) === 7 ? elapsed : days;
      if (memory && days > 0 && at >= since) {
        const chance = recallAfter(weights, memory, away);
        surprises.push(-Math.log(rating > 1 ? chance : 1 - chance));
      }
      memory = nextMemory(weights, memory, away, rating);
    }
  }
  return surprises.reduce((sum, value) => sum + value, 0) / surprises.length;
}

/** Puts them in the database, as if they had answered here, or brought it all from another app. */
export async function saveReader(
  userId: number,
  { answers, cards }: SimulatedReader,
  origin: 'here' | 'import' = 'here',
): Promise<void> {
  const rows: Array<{ id: string }> = await TestDataSource.query(
    `INSERT INTO "StudyCard" (user_id, word_id, reading, added_from)
     SELECT $1, n, 'よみ', 'list' FROM generate_series(1, $2::int) AS n ORDER BY n RETURNING id`,
    [userId, cards.length],
  );
  const idOf = (card: number) => rows[card]?.id ?? '';
  await saveSchedules(
    TestDataSource,
    cards.map((schedule, card) => ({ id: idOf(card), schedule })),
  );
  await TestDataSource.query(
    `INSERT INTO "StudyReview" (user_id, client_id, card_id, reviewed_at, interval, rating, state_before, origin)
     SELECT $1, gen_random_uuid(), v.*, $7
       FROM unnest($2::bigint[], $3::timestamptz[], $4::int[], $5::smallint[], $6::smallint[]) AS v`,
    [
      userId,
      answers.map(({ card }) => idOf(card)),
      answers.map(({ at }) => new Date(at).toISOString()),
      answers.map(({ interval }) => interval),
      answers.map(({ rating }) => rating),
      answers.map(({ stateBefore }) => stateBefore),
      origin === 'here' ? 0 : 2,
    ],
  );
}
