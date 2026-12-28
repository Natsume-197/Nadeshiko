import { replayReviews, type StudyRating, type StudyReview } from '@brigadasos/nadeshiko-shared/study';
import type { StudyRules, StudySchedule } from '@brigadasos/nadeshiko-shared/study';
import { answersOf } from '@brigadasos/nadeshiko-shared/ankiCards';
import type { CardReview } from '@brigadasos/nadeshiko-shared/studyApi';
import type { Db } from '@app/services/study/db';
import { logOfCard } from './log';
import type { QueueCard } from './queue';

/** What Anki last said of a card, and which of the deck's rules are its own. */
export type StoredSchedule = StudySchedule & { rules: number };

export interface DeckCard extends QueueCard {
  rules: number;
}

export type GivenAnswer = StudyReview & { durationMs: number };

/** The answers given here that may not be in what Anki last sent, by card and from the oldest. One that another computer
 * of the reader took gets to this one through AnkiWeb, which can be days later. */
export async function answersSince(
  db: Db,
  deckId: number,
  cards: readonly number[] | null = null,
): Promise<Map<number, GivenAnswer[]>> {
  const rows: Array<{
    card_id: string;
    rating: StudyRating;
    reviewed_at: Date;
    interval: number;
    duration_ms: number;
  }> = await db.query(
    `SELECT r.card_id, r.rating, r.reviewed_at, r.interval, r.duration_ms
       FROM "AnkiReview" r JOIN "AnkiDeck" d ON d.id = r.deck_id
      WHERE r.deck_id = $1 AND r.undone_at IS NULL AND r.refused IS NULL
        AND (r.taken_at IS NULL OR r.taken_at > d.sent_at
             OR r.taken_by <> d.link_id AND r.taken_at > d.sent_at - interval '14 days')
        AND ($2::bigint[] IS NULL OR r.card_id = ANY($2))
      ORDER BY r.reviewed_at, r.created_at, r.client_id`,
    [deckId, cards],
  );
  const answers = new Map<number, GivenAnswer[]>();
  for (const { card_id, rating, reviewed_at, interval, duration_ms } of rows) {
    const review = { rating, reviewedAt: reviewed_at.getTime(), interval, durationMs: duration_ms };
    const card = Number(card_id);
    const before = answers.get(card);
    if (before) before.push(review);
    else answers.set(card, [review]);
  }
  return answers;
}

/** The whole history of a card: what Anki has told of it, and what was answered here that is not there yet. */
export async function historyOfCard(db: Db, deckId: number, card: number): Promise<CardReview[]> {
  const log = await logOfCard(db, deckId, card);
  const told = new Set(log.map(({ at }) => at));
  const here: Array<CardReview & { row: number | null }> = await db.query(
    `SELECT client_id AS id, (extract(epoch FROM reviewed_at) * 1000)::float8 AS at, rating, interval, duration_ms AS ms,
            'web' AS origin, row_id::float8 AS row
       FROM "AnkiReview" WHERE deck_id = $1 AND card_id = $2 AND undone_at IS NULL AND refused IS NULL
      ORDER BY reviewed_at, created_at, client_id`,
    [deckId, card],
  );
  return [
    ...answersOf(log).map(([at, rating, ms, interval], i) => ({
      id: `${at}:${i}`,
      at,
      rating,
      interval,
      ms,
      origin: 'anki',
    })),
    ...here.flatMap(({ row, ...review }) => (row !== null && told.has(row) ? [] : [review])),
  ].sort((a, b) => a.at - b.at);
}

const secondOf = (ms: number) => Math.floor(ms / 1000);

/** Of the answers to a card, the ones after its last one in Anki, which keeps the second of it. One from before leaves the
 * card as it is. */
export const notYetThere = <T extends StudyReview>(answers: readonly T[], lastReviewAt: number | null): T[] =>
  answers.filter(({ reviewedAt }) => secondOf(reviewedAt) > secondOf(lastReviewAt ?? 0));

/** These cards as they are now. The ones that are not in the deck any more are not in the answer. */
export async function cardsNow(
  db: Db,
  deckId: number,
  rules: readonly StudyRules[],
  ids: Iterable<number>,
  answers: ReadonlyMap<number, StudyReview[]>,
): Promise<Map<number, DeckCard>> {
  const rows: Array<{ card_id: string; note_id: string; schedule: StoredSchedule }> = await db.query(
    `SELECT card_id, note_id, schedule FROM "AnkiCard"
      WHERE deck_id = $1 AND card_id = ANY($2::bigint[]) AND schedule IS NOT NULL`,
    [deckId, [...new Set(ids)]],
  );
  const cards = new Map<number, DeckCard>();
  for (const row of rows) {
    const { rules: which, ...sent } = row.schedule;
    const own = rules[which];
    if (!own) continue;
    const id = Number(row.card_id);
    const reviews = notYetThere(answers.get(id) ?? [], sent.lastReviewAt);
    cards.set(id, {
      id,
      note: Number(row.note_id),
      fresh: sent.state === 'new',
      rules: which,
      schedule: replayReviews(reviews, { rules: own, seed: String(id) }, sent),
      answers: reviews.map(({ reviewedAt }) => reviewedAt),
    });
  }
  return cards;
}
