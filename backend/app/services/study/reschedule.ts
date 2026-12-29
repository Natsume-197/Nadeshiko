import type { DataSource } from 'typeorm';
import { type DayLoad, intervalUnder, type StudyRating } from '@brigadasos/nadeshiko-shared/study';
import { studyDayOf, studyDayStart } from '@brigadasos/nadeshiko-shared/studyDay';
import type { MovedDates } from '@brigadasos/nadeshiko-shared/studyApi';
import { CARD_COLUMNS, dayLoadOf, keyOfRow, scheduleOfRow, type StudyCardRow } from './cards';
import { changeStudy, type Db } from './db';
import { type ByDeck, loadByDeck } from './decks';
import { loadStudySettings, todayOf, type StudySettings } from './settings';

/**
 * New settings only reach a card at its next review. A reader who wants them now can move the dates of the cards they
 * already have: first as a preview, day by day, and with a way back afterwards.
 */

/** Days ahead the preview shows. */
const PREVIEW_DAYS = 30;

interface DatedCard extends StudyCardRow {
  /** Its last answer, which is where the interval is written down. */
  client_id: string;
  /** 0 for one that arrived already learned: it keeps its date until it is reviewed. */
  rating: StudyRating | 0;
  /** Days it had before that answer, 0 while it was being learned. */
  days_before: number;
}

async function datedCards(db: Db, userId: number): Promise<DatedCard[]> {
  return db.query(
    `SELECT ${CARD_COLUMNS}, last.client_id, last.rating, greatest(previous.interval, 0) AS days_before
       FROM "StudyCard" c
       CROSS JOIN LATERAL (
         SELECT client_id, rating FROM "StudyReview"
          WHERE card_id = c.id AND undone_at IS NULL ORDER BY reviewed_at DESC, client_id DESC LIMIT 1
       ) last
       LEFT JOIN LATERAL (
         SELECT interval FROM "StudyReview"
          WHERE card_id = c.id AND undone_at IS NULL ORDER BY reviewed_at DESC, client_id DESC OFFSET 1 LIMIT 1
       ) previous ON true
      WHERE c.user_id = $1 AND c.state = 2 AND c.removed_at IS NULL
      ORDER BY c.due_at, c.id`,
    [userId],
  );
}

interface Move {
  card: DatedCard;
  /** The study day it was on. */
  from: number;
  days: number;
  dueAt: number;
}

function planMoves(
  cards: readonly DatedCard[],
  settings: StudySettings,
  { rulesOf }: ByDeck,
): { moves: Move[]; result: MovedDates } {
  const today = todayOf(settings);
  const dayOf = (ms: number) => studyDayOf(ms, settings.timeZone, settings.dayStartHour);
  const load = new Map<number, number>();
  const before = new Array<number>(PREVIEW_DAYS).fill(0);
  const after = new Array<number>(PREVIEW_DAYS).fill(0);
  const count = (days: number[], day: number) => {
    const at = Math.max(today, day) - today;
    if (at < PREVIEW_DAYS) days[at] = (days[at] ?? 0) + 1;
  };
  const daysUnder = (card: DatedCard, ahead?: DayLoad) => {
    const { rating, days_before, deck_id, interval_days } = card;
    if (rating === 0) return interval_days;
    const context = { rules: rulesOf(deck_id), seed: keyOfRow(card), load: ahead };
    return intervalUnder(scheduleOfRow(card), { rating, before: days_before }, context);
  };
  // First the ones that stay, so that the others see how full each day is.
  const leaving = cards.filter((card) => {
    const from = dayOf(card.due_at.getTime());
    if (card.suspended_at === null) count(before, from);
    if (daysUnder(card) !== card.interval_days) return true;
    if (card.suspended_at === null) {
      count(after, from);
      load.set(from, (load.get(from) ?? 0) + 1);
    }
    return false;
  });
  const moves: Move[] = [];
  for (const card of leaving) {
    const { lastReviewAt, dueAt } = scheduleOfRow(card);
    const reviewed = dayOf(lastReviewAt ?? 0);
    const from = dayOf(dueAt);
    const days = daysUnder(card, dayLoadOf(load));
    // One the reader put off does not come back sooner than they said.
    const due = from > reviewed + card.interval_days ? Math.max(from, reviewed + days) : reviewed + days;
    if (card.suspended_at === null) {
      count(after, due);
      load.set(due, (load.get(due) ?? 0) + 1);
    }
    if (Math.max(today, due) !== Math.max(today, from)) {
      moves.push({ card, from, days, dueAt: studyDayStart(due, settings.timeZone, settings.dayStartHour) });
    }
  }
  return { moves, result: { moved: moves.length, cards: cards.length, before, after } };
}

/** What moving the dates to the settings of now would do. `settings` may be ones the reader has not saved yet. */
export async function previewMovedDates(db: Db, userId: number, settings: StudySettings): Promise<MovedDates> {
  return planMoves(await datedCards(db, userId), settings, await loadByDeck(db, userId, settings)).result;
}

/** The interval goes in the card's last answer too: that is what a card is rebuilt from. */
async function writeIntervals(
  db: Db,
  userId: number,
  cards: ReadonlyArray<{ id: string; clientId: string; days: number; dueAt: number }>,
): Promise<void> {
  await db.query(
    `WITH moved AS (
       SELECT * FROM unnest($2::bigint[], $3::uuid[], $4::int[], $5::timestamptz[]) AS v(id, client_id, days, due_at)
     ), cards AS (
       UPDATE "StudyCard" c SET interval_days = m.days, due_at = m.due_at FROM moved m WHERE c.id = m.id
     )
     UPDATE "StudyReview" r SET interval = m.days FROM moved m WHERE r.user_id = $1 AND r.client_id = m.client_id`,
    [
      userId,
      cards.map((card) => card.id),
      cards.map((card) => card.clientId),
      cards.map((card) => card.days),
      cards.map((card) => new Date(card.dueAt).toISOString()),
    ],
  );
}

/** Moves the dates and returns the change, which `undoMovedDates` takes back. */
export async function moveDates(
  dataSource: DataSource,
  userId: number,
): Promise<MovedDates & { batch: string | null }> {
  return changeStudy(dataSource, userId, async (db) => {
    const settings = await loadStudySettings(db, userId);
    const by = await loadByDeck(db, userId, settings);
    const { moves, result } = planMoves(await datedCards(db, userId), settings, by);
    if (moves.length === 0) return { ...result, batch: null };
    const [batch]: Array<{ id: string }> = await db.query(
      `INSERT INTO "StudyBatch" (user_id, kind, summary, before)
       VALUES ($1, 'dates', $2::jsonb, $3::jsonb) RETURNING id`,
      [
        userId,
        JSON.stringify({ moved: result.moved }),
        JSON.stringify(moves.map(({ card, from }) => [card.client_id, card.interval_days, from])),
      ],
    );
    await writeIntervals(
      db,
      userId,
      moves.map(({ card, days, dueAt }) => ({ id: card.id, clientId: card.client_id, days, dueAt })),
    );
    return { ...result, batch: batch?.id ?? null };
  });
}

/** Puts back the dates of the cards that have not been answered since. Null when there is nothing to take back. */
export async function undoMovedDates(
  dataSource: DataSource,
  userId: number,
  batchId: string,
): Promise<{ cards: number } | null> {
  return changeStudy(dataSource, userId, async (db) => {
    const rows: Array<{ before: Array<[clientId: string, days: number, dueDay: number]> }> = await db.query(
      `WITH u AS (
         UPDATE "StudyBatch" SET undone_at = now()
          WHERE user_id = $1 AND id = $2 AND kind = 'dates' AND undone_at IS NULL AND before IS NOT NULL
         RETURNING before
       ) SELECT before FROM u`,
      [userId, batchId],
    );
    const batch = rows[0];
    if (!batch) return null;
    const settings = await loadStudySettings(db, userId);
    const were = new Map(batch.before.map(([clientId, days, dueDay]) => [clientId, { days, dueDay }]));
    const cards = (await datedCards(db, userId)).flatMap((card) => {
      const was = were.get(card.client_id);
      if (!was) return [];
      const dueAt = studyDayStart(was.dueDay, settings.timeZone, settings.dayStartHour);
      return [{ id: card.id, clientId: card.client_id, days: was.days, dueAt }];
    });
    if (cards.length > 0) await writeIntervals(db, userId, cards);
    return { cards: cards.length };
  });
}
