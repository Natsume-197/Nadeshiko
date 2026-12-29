import { randomUUID } from 'node:crypto';
import { setImmediate } from 'node:timers/promises';
import type { DataSource } from 'typeorm';
import {
  applyReview,
  givenInterval,
  isSlipping,
  learnedSchedule,
  MAX_ANSWER_MS,
  newSchedule,
  RATING_FAILED,
  replayReview,
  vocabularyStateOf,
  type ReviewContext,
  type StudyRating,
  type StudyRules,
  type StudySchedule,
} from '@brigadasos/nadeshiko-shared/study';
import { studyDayOf } from '@brigadasos/nadeshiko-shared/studyDay';
import type { SavedAnswer } from '@brigadasos/nadeshiko-shared/studyApi';
import {
  CARD_COLUMNS,
  dayLoadOf,
  type FoundCard,
  type GivenBy,
  keyOfRow,
  loadCardsByKey,
  loadDayLoad,
  loadFailures,
  saveSchedules,
  scheduleOfRow,
  stateCode,
  type StudyCardRow,
  createMissing,
} from './cards';
import { noteOwnAnswers } from '@app/services/anki/ownAnswers';
import { changeStudy, type Db } from './db';
import { type ByDeck, loadByDeck } from './decks';
import { loadStudySettings } from './settings';

export const REVIEW_ORIGIN = { WEB: 0, ANKI: 1, IMPORT: 2 } as const;
const ORIGINS = ['web', 'anki', 'import'] as const;
export const originName = (code: number): (typeof ORIGINS)[number] => ORIGINS[code] ?? 'web';
export const originCode = (name: string): number =>
  name === 'web' ? REVIEW_ORIGIN.WEB : name === 'anki' ? REVIEW_ORIGIN.ANKI : REVIEW_ORIGIN.IMPORT;
/**
 * Not an answer: the card starts again here and what came before no longer counts. With an interval, it starts already
 * learned, which is how a card imported without its reviews arrives.
 */
export const RATING_RESTART = 0;
/** Answers one card can have, many times what a reader gives in years. Its whole history is played again when a late one
 * arrives, and that must stay quick. */
export const MAX_CARD_ANSWERS = 5_000;

/** What gave the word goes with it, for one reviewed for the first time. */
export interface IncomingReview extends GivenBy {
  clientId: string;
  key: string;
  rating: StudyRating;
  reviewedAt: number;
  durationMs: number;
  segmentId: number | null;
}

interface ReviewRow {
  client_id: string;
  card_id: string;
  rating: number;
  reviewed_at: Date;
  interval: number;
  state_before: number;
}

interface Replay {
  schedule: StudySchedule;
  /** Reviews that now say something else about what they found and what they gave. */
  changed: Array<{ clientId: string; stateBefore: number; interval: number }>;
}

/** A card's history played again. Up to `recalculateFrom` every review keeps the date it gave; from there on, what
 * came before it is no longer what it was, so its date is worked out again. */
function replayCard(rows: readonly ReviewRow[], rules: StudyRules, seed: string, recalculateFrom: number): Replay {
  let schedule = newSchedule(Date.now());
  const changed: Replay['changed'] = [];
  let failed = { day: 0, times: 0 };
  for (const row of rows) {
    const reviewedAt = row.reviewed_at.getTime();
    const day = rules.failsToday ? studyDayOf(reviewedAt, rules.timeZone, rules.dayStartHour) : 0;
    if (failed.day !== day) failed = { day, times: 0 };
    if (row.rating === RATING_RESTART) {
      schedule = row.interval > 0 ? learnedSchedule(row.interval, reviewedAt, rules) : newSchedule(Date.now());
      continue;
    }
    const again = reviewedAt >= recalculateFrom;
    const stateBefore = stateCode(schedule.state);
    schedule = replayReview(
      schedule,
      { rating: row.rating as StudyRating, reviewedAt, ...(again ? {} : { interval: row.interval }) },
      { rules, seed, failed: failed.times },
    );
    if (row.rating === RATING_FAILED) failed.times += 1;
    const interval = givenInterval(schedule);
    if (again && (interval !== row.interval || stateBefore !== row.state_before)) {
      changed.push({ clientId: row.client_id, stateBefore, interval });
    }
  }
  return { schedule, changed };
}

/** What the reviews of these cards add up to, with the rules of the deck of each one. `recalculateFrom` says, per card id,
 * from which moment its history is not the one its dates were given with. */
export async function replayCards(
  db: Db,
  cards: readonly StudyCardRow[],
  { rulesOf }: Pick<ByDeck, 'rulesOf'>,
  recalculateFrom: ReadonlyMap<string, number> = new Map(),
): Promise<Array<Replay & { id: string; key: string }>> {
  const rows: ReviewRow[] = await db.query(
    `SELECT client_id, card_id, rating, reviewed_at, interval, state_before
       FROM "StudyReview"
      WHERE card_id = ANY($1::bigint[]) AND undone_at IS NULL
      ORDER BY card_id, reviewed_at, client_id`,
    [cards.map((card) => card.id)],
  );
  const histories = new Map<string, ReviewRow[]>();
  for (const row of rows) {
    const history = histories.get(row.card_id);
    if (history) history.push(row);
    else histories.set(row.card_id, [row]);
  }

  const replayed: Array<Replay & { id: string; key: string }> = [];
  for (const card of cards) {
    const key = keyOfRow(card);
    const from = recalculateFrom.get(card.id) ?? Number.POSITIVE_INFINITY;
    const history = histories.get(card.id) ?? [];
    replayed.push({ id: card.id, key, ...replayCard(history, rulesOf(card.deck_id), key, from) });
    // Hundreds of cards can be played again at once: the other requests get a turn after each.
    await setImmediate();
  }
  return replayed;
}

/** Rebuilds these cards from what their reviews say and stores the result. `recalculateFrom` as in `replayCards`. */
export async function rebuildCards(
  db: Db,
  userId: number,
  cards: readonly StudyCardRow[],
  by: Pick<ByDeck, 'rulesOf'>,
  recalculateFrom?: ReadonlyMap<string, number>,
): Promise<Map<string, StudySchedule>> {
  const rebuilt = await replayCards(db, cards, by, recalculateFrom);
  await saveSchedules(db, rebuilt);
  const changed = rebuilt.flatMap((card) => card.changed);
  if (changed.length > 0) {
    await db.query(
      `UPDATE "StudyReview" r SET state_before = v.state_before, interval = v.interval
         FROM unnest($2::uuid[], $3::smallint[], $4::int[]) AS v(client_id, state_before, interval)
        WHERE r.user_id = $1 AND r.client_id = v.client_id`,
      [
        userId,
        changed.map((review) => review.clientId),
        changed.map((review) => review.stateBefore),
        changed.map((review) => review.interval),
      ],
    );
  }
  return new Map(rebuilt.map((card) => [card.key, card.schedule]));
}

/** The rules that the cards of each deck go by now. */
export const loadRules = async (db: Db, userId: number): Promise<ByDeck> =>
  loadByDeck(db, userId, await loadStudySettings(db, userId));

/** Starts these cards over, now or at another moment, but after all they have been answered. It is written in their
 * history, so an export or a rebuild does not bring the old one back. A new card has nothing to start over: asking twice
 * writes it once. */
export async function restartCards(
  db: Db,
  userId: number,
  rows: readonly StudyCardRow[],
  at: (row: StudyCardRow) => Date | null = () => new Date(),
): Promise<string[]> {
  const started = rows.filter((row) => row.state !== 0);
  const ids = started.map(() => randomUUID());
  await db.query(
    `INSERT INTO "StudyReview" (user_id, client_id, card_id, reviewed_at, rating, state_before)
     SELECT $1, v.client_id, v.card_id, GREATEST(v.at, last.at + interval '1 millisecond'), ${RATING_RESTART}, v.state
       FROM unnest($2::uuid[], $3::bigint[], $4::timestamptz[], $5::smallint[]) AS v(client_id, card_id, at, state)
       CROSS JOIN LATERAL (SELECT max(reviewed_at) AS at FROM "StudyReview" WHERE card_id = v.card_id) last`,
    [
      userId,
      ids,
      started.map((row) => row.id),
      started.map((row) => at(row)?.toISOString()),
      started.map((row) => row.state),
    ],
  );
  await rebuildCards(db, userId, rows, await loadRules(db, userId));
  return ids;
}

/** The cards with these keys, each with what was giving its word. A word without one gets it, and one whose card went away
 * with its deck starts over in the one that gives it now, from when it left, unless it was `answered` before that. */
export async function givenCards(
  db: Db,
  userId: number,
  given: ReadonlyMap<string, GivenBy>,
  answered: ReadonlyMap<string, number> = new Map(),
): Promise<Map<string, FoundCard>> {
  const cards = await loadCardsByKey(db, userId, [...given.keys()]);
  const free = [...cards].filter(
    ([key, card]) => card.free && (answered.get(key) ?? Infinity) >= (card.removed_at?.getTime() ?? 0),
  );
  if (free.length > 0) {
    const by = free.map(([key]) => given.get(key));
    const [moved]: [Array<{ id: string }>] = await db.query(
      `UPDATE "StudyCard" c SET removed_at = NULL, suspended_at = NULL, source_id = v.source_id, deck_id = v.deck_id
         FROM (SELECT v.id, s.id AS source_id, d.id AS deck_id
                 FROM unnest($2::bigint[], $3::int[], $4::int[]) AS v(id, deck_id, source_id)
                 LEFT JOIN "StudySource" s ON s.id = v.source_id AND s.user_id = $1
                 JOIN "StudyDeck" d ON d.id = COALESCE(v.deck_id, s.deck_id) AND d.user_id = $1 AND d.removed_at IS NULL
              ) v
        WHERE c.id = v.id RETURNING c.id`,
      [
        userId,
        free.map(([, card]) => card.id),
        by.map((one) => one?.deckId ?? null),
        by.map((one) => one?.sourceId ?? null),
      ],
    );
    const back = free.filter(([, card]) => moved.some(({ id }) => id === card.id));
    await restartCards(
      db,
      userId,
      back.map(([, card]) => card),
      (card) => card.removed_at,
    );
    const keys = back.map(([key]) => key);
    for (const [key, card] of await loadCardsByKey(db, userId, keys)) cards.set(key, card);
  }
  await createMissing(db, userId, given, cards);
  return cards;
}

/** When each card was last answered or started over, and how many times it has been. */
async function lastEvents(db: Db, cardIds: readonly string[]): Promise<Map<string, { at: number; count: number }>> {
  const rows: Array<{ card_id: string; last: Date; count: number }> = await db.query(
    `SELECT card_id, max(reviewed_at) AS last, count(*)::int AS count FROM "StudyReview"
      WHERE card_id = ANY($1::bigint[]) AND undone_at IS NULL GROUP BY card_id`,
    [cardIds],
  );
  return new Map(rows.map((row) => [row.card_id, { at: row.last.getTime(), count: row.count }]));
}

interface PreparedReview extends IncomingReview {
  cardId: string;
  /** The deck that its card is in, whose day it takes a place of. */
  inDeck: number | null;
  stateBefore: number;
  interval: number;
}

async function insertReviews(db: Db, userId: number, reviews: readonly PreparedReview[]): Promise<void> {
  if (reviews.length === 0) return;
  await db.query(
    `INSERT INTO "StudyReview"
       (user_id, client_id, card_id, reviewed_at, interval, duration_ms, segment_id, rating, state_before, origin, deck_id)
     SELECT $1, v.* FROM unnest($2::uuid[], $3::bigint[], $4::timestamptz[], $5::int[], $6::int[], $7::int[],
                                $8::smallint[], $9::smallint[], $10::smallint[], $11::int[]) AS v`,
    [
      userId,
      reviews.map((r) => r.clientId),
      reviews.map((r) => r.cardId),
      reviews.map((r) => new Date(r.reviewedAt).toISOString()),
      reviews.map((r) => r.interval),
      reviews.map((r) => Math.round(Math.min(MAX_ANSWER_MS, Math.max(0, r.durationMs)))),
      reviews.map((r) => r.segmentId),
      reviews.map((r) => r.rating),
      reviews.map((r) => r.stateBefore),
      reviews.map(() => REVIEW_ORIGIN.WEB),
      reviews.map((r) => r.inDeck),
    ],
  );
  await noteOwnAnswers(db, userId, reviews);
}

/** The cards that an answer paused: its own and, of a word that is read, the one by ear too. */
const PAUSED_BY = `FROM unnest($2::bigint[], $3::timestamptz[]) AS v(id, at) JOIN "StudyCard" r ON r.id = v.id
  WHERE c.user_id = $1 AND r.user_id = $1
    AND (c.id = r.id OR r.kind = 0 AND c.kind = 1 AND c.word_id = r.word_id AND c.reading = r.reading)`;

/** Pauses the words that keep slipping away, for a reader who wants that. The time is the one of the answer, so taking
 * it back finds what it paused. */
async function pauseSlipping(db: Db, userId: number, answers: ReadonlyArray<{ cardId: string; reviewedAt: number }>) {
  if (answers.length === 0) return;
  await db.query(
    `UPDATE "StudyCard" c SET suspended_at = v.at ${PAUSED_BY} AND c.suspended_at IS NULL AND c.removed_at IS NULL`,
    [userId, answers.map(({ cardId }) => cardId), answers.map(({ reviewedAt }) => new Date(reviewedAt).toISOString())],
  );
}

/**
 * Stores a batch of answers and moves their cards. Safe to repeat: an answer is known by the id its device gave it, so
 * a retry after a lost connection counts once. Answers that arrive late (another device, a day offline) are put where
 * they belong in the card's history, which is then replayed.
 */
export async function saveReviews(
  dataSource: DataSource,
  userId: number,
  incoming: readonly IncomingReview[],
): Promise<{ results: SavedAnswer[]; vocabularyChanged: boolean }> {
  if (incoming.length === 0) return { results: [], vocabularyChanged: false };
  return changeStudy(dataSource, userId, async (db) => {
    const settings = await loadStudySettings(db, userId);
    const by = await loadByDeck(db, userId, settings);
    const seen = new Set(
      (
        (await db.query(`SELECT client_id FROM "StudyReview" WHERE user_id = $1 AND client_id = ANY($2::uuid[])`, [
          userId,
          incoming.map((review) => review.clientId),
        ])) as Array<{ client_id: string }>
      ).map((row) => row.client_id),
    );

    const cards = await givenCards(
      db,
      userId,
      new Map(incoming.map((review) => [review.key, review])),
      new Map(incoming.map((review) => [review.key, review.reviewedAt])),
    );
    const load = await loadDayLoad(db, userId, settings);
    const cardIds = [...cards.values()].map((card) => card.id);
    const failures = await loadFailures(db, settings, cardIds, Math.min(...incoming.map((one) => one.reviewedAt)));

    const now = Date.now();
    const schedules = new Map([...cards].map(([key, row]) => [key, scheduleOfRow(row)]));
    const events = await lastEvents(db, cardIds);
    /** Per card id, the oldest answer of this batch that belongs before something already recorded. */
    const late = new Map<string, number>();
    const { slipAt } = settings.options;
    /** The answers that pause their word. */
    const slipped: PreparedReview[] = [];
    const prepared: PreparedReview[] = [];
    const statuses = new Map<string, SavedAnswer['status']>();

    for (const review of [...incoming].sort((a, b) => a.reviewedAt - b.reviewedAt)) {
      const card = cards.get(review.key);
      const schedule = schedules.get(review.key);
      if (seen.has(review.clientId)) {
        if (!statuses.has(review.clientId)) statuses.set(review.clientId, 'duplicate');
        continue;
      }
      const { at: last, count } = (card && events.get(card.id)) ?? { at: 0, count: 0 };
      if (!card || !schedule || count >= MAX_CARD_ANSWERS) {
        statuses.set(review.clientId, 'unknown');
        continue;
      }
      seen.add(review.clientId);
      events.set(card.id, { at: last, count: count + 1 });
      // A device whose clock runs ahead cannot push a card into the future.
      const reviewedAt = Math.min(review.reviewedAt, now);
      if (reviewedAt < last && !late.has(card.id)) late.set(card.id, reviewedAt);
      const failed = failures.of(card.id, reviewedAt);
      const rules = by.rulesOf(card.deck_id);
      const { slipPause } = by.settingsOf(card.deck_id).options;
      const context: ReviewContext = { rules, seed: review.key, load: dayLoadOf(load), failed };
      const next = applyReview(schedule, review.rating, reviewedAt, context);
      if (review.rating === RATING_FAILED) failures.add(card.id, reviewedAt);
      if (next.state === 'review') {
        const day = studyDayOf(next.dueAt, rules.timeZone, rules.dayStartHour);
        load.set(day, (load.get(day) ?? 0) + 1);
      }
      schedules.set(review.key, next);
      const answer = {
        ...review,
        reviewedAt,
        cardId: card.id,
        inDeck: card.deck_id,
        stateBefore: stateCode(schedule.state),
        interval: givenInterval(next),
      };
      prepared.push(answer);
      if (slipPause && next.lapses > schedule.lapses && isSlipping(next.lapses, slipAt)) slipped.push(answer);
      statuses.set(review.clientId, 'saved');
    }

    await insertReviews(db, userId, prepared);
    await pauseSlipping(db, userId, slipped);
    const touched = new Set(prepared.map((review) => review.key));
    await saveSchedules(
      db,
      [...touched].flatMap((key) => {
        const row = cards.get(key);
        const schedule = schedules.get(key);
        return row && schedule && !late.has(row.id) ? [{ id: row.id, schedule }] : [];
      }),
    );
    const lateRows = [...cards.values()].filter((card) => late.has(card.id));
    if (lateRows.length > 0) {
      const rebuilt = await rebuildCards(db, userId, lateRows, by, late);
      for (const [key, schedule] of rebuilt) schedules.set(key, schedule);
    }

    const vocabularyChanged =
      slipped.length > 0 ||
      [...touched].some((key) => {
        const was = cards.get(key);
        const is = schedules.get(key);
        if (!was || !is || was.kind >= 2) return false;
        // One they had said they did not know can be known by this answer, whatever its card said before.
        return vocabularyStateOf(is) === 'known' || vocabularyStateOf(is) !== vocabularyStateOf(scheduleOfRow(was));
      });
    return {
      vocabularyChanged,
      results: incoming.map((review) => ({
        clientId: review.clientId,
        key: review.key,
        status: statuses.get(review.clientId) ?? 'unknown',
        schedule: schedules.get(review.key) ?? null,
      })),
    };
  });
}

export interface UndoneReview {
  key: string;
  schedule: StudySchedule;
}

/** Takes an answer back: its card returns to where the rest of its history leaves it. Null when there is none. */
export async function undoReview(
  dataSource: DataSource,
  userId: number,
  clientId: string,
): Promise<UndoneReview | null> {
  return (await undoReviews(dataSource, userId, [clientId]))[0] ?? null;
}

/** Takes several back at once, such as many cards started over by mistake. Returns the cards that moved. */
export async function undoReviews(
  dataSource: DataSource,
  userId: number,
  clientIds: readonly string[],
): Promise<UndoneReview[]> {
  return changeStudy(dataSource, userId, async (db) => {
    const taken: Array<{ card_id: string; reviewed_at: Date }> = await db.query(
      `WITH u AS (
         UPDATE "StudyReview" SET undone_at = now()
          WHERE user_id = $1 AND client_id = ANY($2::uuid[]) AND undone_at IS NULL
         RETURNING card_id, reviewed_at
       ) SELECT card_id, reviewed_at FROM u ORDER BY reviewed_at DESC`,
      [userId, clientIds],
    );
    if (taken.length === 0) return [];
    await db.query(`UPDATE "StudyCard" c SET suspended_at = NULL ${PAUSED_BY} AND c.suspended_at = v.at`, [
      userId,
      taken.map((review) => review.card_id),
      taken.map((review) => review.reviewed_at.toISOString()),
    ]);
    // Usually the last answer, so nothing after it changes; with another device in between, what came later does. Of
    // several, the first one counts, which is the last here.
    const from = new Map(taken.map((review) => [review.card_id, review.reviewed_at.getTime()]));
    const cards: StudyCardRow[] = await db.query(
      `SELECT ${CARD_COLUMNS} FROM "StudyCard" c WHERE c.id = ANY($1::bigint[]) AND c.user_id = $2`,
      [[...from.keys()], userId],
    );
    const rebuilt = await rebuildCards(db, userId, cards, await loadRules(db, userId), from);
    return [...rebuilt].map(([key, schedule]) => ({ key, schedule }));
  });
}
