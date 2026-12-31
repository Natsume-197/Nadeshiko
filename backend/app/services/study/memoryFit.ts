import type { DataSource } from 'typeorm';
import type { FSRSItem, FSRSReview } from '@open-spaced-repetition/binding';
import { logger } from '@config/log';
import {
  type FsrsVersion,
  type Memory,
  nextMemory,
  readWeights,
  recallAfter,
  versionOf,
} from '@brigadasos/nadeshiko-shared/fsrs';
import { DEFAULT_FSRS, type StudyRating } from '@brigadasos/nadeshiko-shared/study';
import { ANSWERS_TO_FIT, type StudyMemory } from '@brigadasos/nadeshiko-shared/studyApi';
import { studyDayOf, DAY_MS } from '@brigadasos/nadeshiko-shared/studyDay';
import { CARD_COLUMNS, type StudyCardRow } from './cards';
import { changeStudy, type Db, sqlTime } from './db';
import { loadRules, RATING_RESTART, replayCards } from './reviews';
import { loadStudySettings, rulesOf, saveStudySettings, type StudySettings, updateStudySettings } from './settings';

/**
 * Dates that fit each reader. Everybody starts with the weights of an average memory, those of the version of FSRS they
 * use; with enough answers, others that describe the reader's own can be learned from them. Those are taken only when
 * they foresee the reader's newest answers better than the ones in use, and no date moves: they count from each card's
 * next review.
 *
 * `StudySettings.weights_checked_at` is when the last look at a reader began. It is empty when they are to be looked at
 * as soon as possible: an import has ended, or their weights or their FSRS have changed, by whoever's hand, and the
 * memory of their cards is not worked out with them yet. So a fit that is cut off halfway is finished by the next one.
 *
 * They can also ask for one, and then they wait for it in front of their screen: `fit_asked_at`, until it is over.
 */

/** They are looked at again with this many times the answers of the last look, and not before these days. */
const GROWTH = 1.2;
const DAYS_BETWEEN = 3;
/** The share of the answers, the newest, that new weights are put to the test with. */
const TESTED = 0.2;
/** Forgotten words there must be among those. With fewer, chance decides. */
const MIN_FORGOTTEN = 10;
/** Answers of one card that teach. What each says is learned from all the ones before it, so long histories cost. */
const MAX_LENGTH = 64;
/** Answers of one reader that are read, about. They say all there is to say, and more would not fit in the process. */
const MAX_ANSWERS = 100_000;
/** Cards worked out again at a time, while the reader's own answers wait. */
const STEP_CARDS = 50;
/** How long somebody who asks waits. By then whoever had to do it is not there. */
const WAIT_MINUTES = 15;

interface PastAnswer {
  at: number;
  /** Study days since the answer before; 0 on the same day. */
  days: number;
  /** The time since then, in days with their fraction. */
  elapsed: number;
  rating: StudyRating;
}

/** How long since the answer before, as this version of FSRS counts it. */
const sinceLast = ({ days, elapsed }: PastAnswer, version: FsrsVersion): number => (version === 7 ? elapsed : days);

/** The answers to a card since it was new, oldest first. */
export type History = PastAnswer[];

/** The native library, loaded only to train: asking who needs it does not take it. */
async function loadTrainer() {
  const trainer = await import('@open-spaced-repetition/binding');
  // Without its native file it goes on with a WebAssembly copy, slower and much larger.
  if (trainer.__napiBindingTarget !== 'native') throw new Error('The native FSRS library could not be loaded');
  return trainer;
}

/** Weights learned from the answers up to `until`. Null when they are not usable. FSRS-7 also learns from the answers of
 * one same day. */
async function learn(
  histories: readonly History[],
  until: number,
  relearningSteps: number,
  version: FsrsVersion,
): Promise<number[] | null> {
  const { computeParameters, FSRSBindingItem, FSRSBindingReview } = await loadTrainer();
  const items: Array<{ at: number; item: FSRSItem }> = [];
  for (const history of histories) {
    const reviews: FSRSReview[] = [];
    for (const answer of history.slice(0, MAX_LENGTH)) {
      if (answer.at > until) break;
      reviews.push(new FSRSBindingReview(answer.rating, sinceLast(answer, version)));
      const teaches = version === 7 ? reviews.length > 1 : answer.days > 0;
      if (teaches) items.push({ at: answer.at, item: new FSRSBindingItem(reviews) });
    }
  }
  // The last ones count more, as they should: a memory changes.
  items.sort((a, b) => a.at - b.at);
  const weights = await computeParameters(
    items.map(({ item }) => item),
    // `timeout`: how often it is asked whether it has finished, in milliseconds. It is quicker than the usual 500.
    { modelVersion: `FSRS-${version}`, enableShortTerm: true, numRelearningSteps: relearningSteps, timeout: 50 },
  );
  return readWeights(weights.map((weight) => Math.round(weight * 10_000) / 10_000));
}

interface Foreseen {
  knew: boolean;
  /** The chance of knowing it that each one gave, before the answer. */
  byLearned: number;
  byUsed: number;
}

/** What two sets of weights said about every answer after `from` that came on another day, which is what dates are for. */
function foresee(
  histories: readonly History[],
  from: number,
  learned: readonly number[],
  used: readonly number[],
): Foreseen[] {
  const foreseen: Foreseen[] = [];
  const version = versionOf(used);
  for (const history of histories) {
    let ofLearned: Memory | null = null;
    let ofUsed: Memory | null = null;
    for (const answer of history) {
      const { at, days, rating } = answer;
      const since = sinceLast(answer, version);
      if (ofLearned && ofUsed && days > 0 && at > from) {
        foreseen.push({
          knew: rating > 1,
          byLearned: recallAfter(learned, ofLearned, since),
          byUsed: recallAfter(used, ofUsed, since),
        });
      }
      ofLearned = nextMemory(learned, ofLearned, since, rating);
      ofUsed = nextMemory(used, ofUsed, since, rating);
    }
  }
  return foreseen;
}

/** How wrong a chance was about an answer: nothing when it was certain of it, more the less it expected it. */
const surprise = (chance: number, knew: boolean) => -Math.log(knew ? chance : 1 - chance);

/** The average of these gains, in standard errors. Chance alone seldom gives 2. */
function clearness(gains: readonly number[]): number {
  const average = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
  const gain = average(gains);
  return gain / Math.sqrt(average(gains.map((value) => (value - gain) ** 2)) / gains.length);
}

/**
 * Weights that suit this reader better than the ones in use, or null. They are of the same version of FSRS, learned from
 * the older answers and put to the test with the newest, which they have not seen. There they must be clearly less
 * surprised than the ones in use, and also less than somebody who only knows how many of those answers are right:
 * whoever answers at random is foreseen just as well that way, and such answers say nothing about when a word is
 * forgotten.
 */
export async function betterWeights(
  histories: readonly History[],
  used: readonly number[],
  relearningSteps: number,
): Promise<number[] | null> {
  const times = histories
    .flatMap((history) => history.flatMap(({ at, days }) => (days > 0 ? [at] : [])))
    .sort((a, b) => a - b);
  const until = times[Math.floor(times.length * (1 - TESTED)) - 1];
  if (until === undefined) return null;
  const version = versionOf(used);
  const learned = await learn(histories, until, relearningSteps, version);
  if (!learned) return null;

  const foreseen = foresee(histories, until, learned, used);
  const forgotten = foreseen.filter(({ knew }) => !knew).length;
  if (forgotten < MIN_FORGOTTEN) return null;
  const share = 1 - forgotten / foreseen.length;
  const gainOver = (chanceOf: (answer: Foreseen) => number) =>
    clearness(
      foreseen.map((answer) => surprise(chanceOf(answer), answer.knew) - surprise(answer.byLearned, answer.knew)),
    );
  if (!(gainOver(({ byUsed }) => byUsed) >= 2 && gainOver(() => share) >= 1)) return null;

  return learn(histories, Number.POSITIVE_INFINITY, relearningSteps, version);
}

/** Every card's answers that count, with the days between them on the reader's calendar. With too many `answers`, those
 * of one card in every two, or three: their numbers have nothing to do with the words. */
async function loadHistories(
  db: Db,
  userId: number,
  answers: number,
  { timeZone, dayStartHour }: StudySettings,
): Promise<History[]> {
  const rows: Array<{ card_id: string; rating: number; reviewed_at: Date; interval: number }> = await db.query(
    `SELECT card_id, rating, reviewed_at, interval FROM "StudyReview"
      WHERE user_id = $1 AND undone_at IS NULL AND card_id % $2 = 0 ORDER BY card_id, reviewed_at, client_id`,
    [userId, Math.ceil(answers / MAX_ANSWERS)],
  );
  const histories: History[] = [];
  let history: History = [];
  let cardId = '';
  let before = { at: 0, day: 0 };
  for (const row of rows) {
    const restart = row.rating === RATING_RESTART;
    if (restart || row.card_id !== cardId) {
      cardId = row.card_id;
      history = [];
      // Nobody saw how a card that arrived already learned was learned, so its answers cannot teach.
      if (!(restart && row.interval > 0)) histories.push(history);
    }
    if (restart) continue;
    const at = row.reviewed_at.getTime();
    const day = studyDayOf(at, timeZone, dayStartHour);
    const first = history.length === 0;
    history.push({
      at,
      days: first ? 0 : day - before.day,
      elapsed: first ? 0 : (at - before.at) / DAY_MS,
      rating: row.rating as StudyRating,
    });
    before = { at, day };
  }
  return histories;
}

/** What a reader needs. */
interface Visit {
  userId: number;
  /** When the query that says all this began. Whoever asks later is not in it. */
  since: string;
  /** Answers that count now. */
  answers: number;
  /** They wait for it. */
  asked: boolean;
  /** The memory of their cards has to be worked out again. */
  changed: boolean;
  /** Many of the answers of the last look are gone, because an import was taken back. What was learned from them goes. */
  fewer: boolean;
  /** To look for better weights: they ask for it, or their answers are enough, and other than at the last look. */
  due: boolean;
}

/** The answers of a reader that count. */
const answersOf = (userId: string) =>
  `(SELECT count(*)::int FROM "StudyReview" WHERE user_id = ${userId} AND undone_at IS NULL AND rating <> ${RATING_RESTART})`;

const WAITS = `s.fit_asked_at > now() - interval '${WAIT_MINUTES} minutes'`;
/** Nobody has begun with it. One that took the process down does not begin again. */
const ASKED = `COALESCE(${WAITS} AND s.fit_asked_at > COALESCE(s.weights_checked_at, '-infinity'), FALSE)`;

/** What there is to work out weights of their own from. */
export async function loadMemory(db: Db, userId: number): Promise<StudyMemory> {
  const [row]: StudyMemory[] = await db.query(
    `SELECT ${answersOf('$1')} AS answers,
            EXISTS (SELECT 1 FROM "StudySettings" s WHERE s.user_id = $1 AND ${WAITS}) AS asked`,
    [userId],
  );
  return row ?? { answers: 0, asked: false };
}

export async function askForFit(db: Db, userId: number): Promise<void> {
  await db.query('UPDATE "StudySettings" SET fit_asked_at = statement_timestamp() WHERE user_id = $1', [userId]);
}

/** Nobody waits any more for what will not come: this reader, or all of them. */
export async function giveUp(db: Db, userId: number | null = null): Promise<void> {
  await db.query(
    'UPDATE "StudySettings" SET fit_asked_at = NULL WHERE fit_asked_at IS NOT NULL AND user_id = COALESCE($1, user_id)',
    [userId],
  );
}

/** They have not turned the fitting off, and their weights are not of their own hand. */
const LETS_US_FIT = `s.options->'autoFit' IS DISTINCT FROM 'false' AND (s.weights IS NULL OR s.weights_from IN ('fit', 'import'))`;

/** The readers who need something, or only those who wait for it. Weights typed by hand are left alone, unless they ask.
 * The ones whose cards have to be worked out come last: whatever goes wrong there would come back every hour, before
 * anybody else had their turn. */
export async function readersToFit(db: Db, onlyAsked = false): Promise<Visit[]> {
  return db.query(
    `SELECT * FROM (
       SELECT s.user_id AS "userId", statement_timestamp()::text AS since, r.answers, ${ASKED} AS asked,
              s.weights_checked_at IS NULL AS changed,
              r.answers * $2::float8 < s.weights_reviews AS fewer,
              ${ASKED} OR (r.answers >= $1
                AND (r.answers >= s.weights_reviews * $2::float8 OR r.answers * $2::float8 < s.weights_reviews)
                AND ${LETS_US_FIT}) AS due
         FROM "StudySettings" s
        CROSS JOIN LATERAL ${answersOf('s.user_id')} AS r(answers)
        WHERE ${ASKED}
           OR (NOT $4 AND (s.weights_checked_at IS NULL
                           OR (s.weights_checked_at < now() - $3 * interval '1 day' AND ${LETS_US_FIT})))
        ORDER BY s.weights_checked_at NULLS LAST, s.user_id
     ) reader WHERE changed OR due`,
    [ANSWERS_TO_FIT, GROWTH, DAYS_BETWEEN, onlyAsked],
  );
}

/** Whether a reader still has the weights and the FSRS they had. */
const sameMemory = (one: StudySettings, other: StudySettings): boolean =>
  one.weightsAt === other.weightsAt && one.options.fsrs === other.options.fsrs;

/** Notes that this reader has been looked at, and since when: whoever asks for it later has another turn. False when
 * another process has done it, or when their weights are not the ones of `settings` any more. */
async function noteLook(
  db: Db,
  userId: number,
  { weightsAt, options }: StudySettings,
  since: string,
): Promise<boolean> {
  const rows: unknown[] = await db.query(
    `WITH looked AS (
       UPDATE "StudySettings" s SET weights_checked_at = $5::timestamptz
        WHERE user_id = $1 AND weights_at IS NOT DISTINCT FROM $2::timestamptz
          AND COALESCE((options->>'fsrs')::int, ${DEFAULT_FSRS}) = $4
          AND (weights_checked_at IS NULL OR weights_checked_at < now() - $3 * interval '1 day' OR ${ASKED})
       RETURNING user_id
     ) SELECT user_id FROM looked`,
    [userId, sqlTime(weightsAt), DAYS_BETWEEN, options.fsrs, since],
  );
  return rows.length > 0;
}

/** Works out the memory of every card again, with the weights of now. Its date and its interval stay. */
async function refreshMemories(dataSource: DataSource, userId: number): Promise<void> {
  const cards: Array<{ id: string }> = await dataSource.query(
    `SELECT id FROM "StudyCard" WHERE user_id = $1 AND stability IS NOT NULL ORDER BY id`,
    [userId],
  );
  for (let from = 0; from < cards.length; from += STEP_CARDS) {
    await changeStudy(dataSource, userId, async (db) => {
      const rows: StudyCardRow[] = await db.query(
        `SELECT ${CARD_COLUMNS} FROM "StudyCard" c WHERE c.id = ANY($1::bigint[])`,
        [cards.slice(from, from + STEP_CARDS).map((card) => card.id)],
      );
      const replayed = await replayCards(db, rows, await loadRules(db, userId));
      await db.query(
        `UPDATE "StudyCard" c SET stability = v.stability, difficulty = v.difficulty,
                                  stability_slow = v.stability_slow, stability_fast = v.stability_fast
           FROM unnest($1::bigint[], $2::float8[], $3::float8[], $4::float8[], $5::float8[])
                  AS v(id, stability, difficulty, stability_slow, stability_fast)
          WHERE c.id = v.id`,
        [
          replayed.map((card) => card.id),
          replayed.map((card) => card.schedule.stability),
          replayed.map((card) => card.schedule.difficulty),
          replayed.map((card) => card.schedule.traces?.slow ?? null),
          replayed.map((card) => card.schedule.traces?.fast ?? null),
        ],
      );
    });
  }
}

/** Looks at one reader. True when they got new weights. */
async function visit(
  dataSource: DataSource,
  { userId, since, answers, asked, changed, fewer, due }: Visit,
): Promise<boolean> {
  if (fewer) {
    await updateStudySettings(dataSource, userId, ({ weightsFrom }) =>
      weightsFrom === 'fit' ? { weights: null } : {},
    );
  }
  const settings = await loadStudySettings(dataSource, userId);
  if (changed) await refreshMemories(dataSource, userId);
  // Before training: one whose fit takes the process down does not do it again every hour.
  if (!(await noteLook(dataSource, userId, settings, since)) || !due) return false;

  const histories = await loadHistories(dataSource, userId, answers, settings);
  const weights = await betterWeights(histories, rulesOf(settings).weights, settings.options.relearningSteps.length);
  const adopted = await changeStudy(dataSource, userId, async (db) => {
    const now = await loadStudySettings(db, userId);
    // The reader may have changed their mind meanwhile. One who still waits has another turn.
    if (!(asked || now.options.autoFit) || !sameMemory(now, settings)) return null;
    const after = weights && (await saveStudySettings(db, userId, { weights, weightsFrom: 'fit' }));
    await db.query(
      `UPDATE "StudySettings" SET weights_reviews = $2, weights_looked_at = $3, fit_asked_at = NULL WHERE user_id = $1`,
      [userId, answers, sqlTime(after?.weightsAt ?? Date.now())],
    );
    return after;
  });
  if (!adopted) return false;
  await refreshMemories(dataSource, userId);
  await noteLook(dataSource, userId, adopted, since);
  return true;
}

/** Looks at the readers who need it, one after the other, until `until`; the rest wait for the next time. Whoever asks
 * for it meanwhile goes before them. */
export async function fitReaders(dataSource: DataSource, until: number): Promise<void> {
  // Before anybody's turn is taken: without the library, nobody should lose it.
  await loadTrainer();
  const done = { looked: 0, adjusted: 0, failed: 0 };
  let waiting = await readersToFit(dataSource);
  while (Date.now() <= until) {
    const [asker] = await readersToFit(dataSource, true);
    const reader = asker ?? waiting[0];
    if (!reader) break;
    waiting = waiting.filter(({ userId }) => userId !== reader.userId);
    done.looked++;
    try {
      if (await visit(dataSource, reader)) done.adjusted++;
    } catch (error) {
      done.failed++;
      logger.error({ err: error, userId: reader.userId }, 'Could not fit the study weights of a reader');
      await giveUp(dataSource, reader.userId);
    }
  }
  logger.info(done, 'study weights fitted');
}
