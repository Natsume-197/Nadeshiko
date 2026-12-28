import type { DataSource } from 'typeorm';
import type {
  AnkiDeckAnswer,
  AnkiDeckAnswerResult,
  AnkiDeckDelivery,
  SavedDeckAnswer,
} from '@brigadasos/nadeshiko-shared/ankiDeck';
import type { StudyRating, StudySchedule } from '@brigadasos/nadeshiko-shared/study';
import { DuplicateKeyError } from '@app/errors';
import { changeStudy, type Db } from '@app/services/study/db';
import { loadStudySettings } from '@app/services/study/settings';
import { isOnHold } from '../hold';
import { LINKED } from '../links';
import { answersSince, cardsNow } from './cards';
import { type Deck, deckRules, loadDecks, WAITING } from './deck';
import { moveEntries } from './listing';

/** Answers to the decks given here, on their way to Anki. They are the only thing that is born here: the rest is Anki's. */

/** Answers of one reader that may wait for an Anki, months of them. */
const MAX_WAITING = 20_000;
/** Answers in one delivery. The add-on asks again until there are none. */
const DELIVERY = 500;
/** Without an answer for these seconds, a reader has stopped even if they have not left the page. */
const PAUSE = 30;

export async function countWaiting(db: Db, decks: ReadonlyArray<Pick<Deck, 'id'>>): Promise<number> {
  const [row]: Array<{ waiting: number }> = await db.query(
    `SELECT count(*)::int AS waiting FROM "AnkiReview" WHERE deck_id = ANY($1::int[]) AND ${WAITING}`,
    [decks.map(({ id }) => id)],
  );
  return row?.waiting ?? 0;
}

/** Where these cards are after an answer, here and in the lists. The ones that have left the deck are not in the answer. */
async function moveCards(
  db: Db,
  deck: Deck,
  timeZone: string,
  cards: readonly number[],
): Promise<Map<number, StudySchedule>> {
  const now = await cardsNow(db, deck.id, deckRules(deck, timeZone), cards, await answersSince(db, deck.id, cards));
  const schedules = new Map([...now].map(([id, { schedule }]) => [id, schedule]));
  await moveEntries(db, deck.id, schedules);
  return schedules;
}

/** Which of these decks each answer is for: the one that has its card now, or else the one that dealt it. */
async function deckOfEach(
  db: Db,
  decks: readonly Deck[],
  answers: readonly AnkiDeckAnswer[],
): Promise<Array<Deck | undefined>> {
  const rows: Array<{ card_id: string; decks: number[] }> = await db.query(
    `SELECT card_id, array_agg(deck_id ORDER BY deck_id) AS decks FROM "AnkiCard"
      WHERE deck_id = ANY($1::int[]) AND card_id = ANY($2::bigint[]) AND schedule IS NOT NULL GROUP BY card_id`,
    [decks.map(({ id }) => id), answers.map(({ card }) => card)],
  );
  const holders = new Map(rows.map((row) => [Number(row.card_id), row.decks]));
  return answers.map(({ card, deck }) => {
    const now = holders.get(card) ?? [];
    const id = now.length === 0 || (deck !== null && now.includes(deck)) ? deck : now[0];
    return decks.find((one) => one.id === id);
  });
}

/** Keeps answers for Anki. The ones already here change nothing, and an answer stays even if its card has left the deck:
 * the reader gave it. */
export async function saveAnswers(
  dataSource: DataSource,
  userId: number,
  answers: readonly AnkiDeckAnswer[],
): Promise<SavedDeckAnswer[]> {
  const { timeZone } = await loadStudySettings(dataSource, userId);
  return changeStudy(dataSource, userId, async (db) => {
    const decks = await loadDecks(db, userId);
    const isFull = (await countWaiting(db, decks)) + answers.length > MAX_WAITING;
    const deckOf = await deckOfEach(db, isFull ? [] : decks, answers);
    const kept = answers.flatMap((answer, i) => {
      const deck = deckOf[i];
      return deck ? [{ ...answer, deck }] : [];
    });
    const now = Date.now();
    const added: Array<{ client_id: string }> = await db.query(
      `INSERT INTO "AnkiReview" (user_id, deck_id, client_id, card_id, rating, reviewed_at, duration_ms, interval)
       SELECT $1::int, * FROM unnest($2::int[], $3::uuid[], $4::bigint[], $5::smallint[], $6::timestamptz[], $7::int[], $8::int[])
       ON CONFLICT DO NOTHING RETURNING client_id`,
      [
        userId,
        kept.map(({ deck }) => deck.id),
        kept.map(({ clientId }) => clientId),
        kept.map(({ card }) => card),
        kept.map(({ rating }) => rating),
        // A device can have its clock ahead.
        kept.map(({ reviewedAt }) => new Date(Math.min(now, reviewedAt))),
        kept.map(({ durationMs }) => durationMs),
        kept.map(({ interval }) => interval),
      ],
    );
    const saved = new Set(added.map((row) => row.client_id));
    const schedules = new Map<number, Map<number, StudySchedule>>();
    for (const deck of new Set(kept.map((answer) => answer.deck))) {
      const cards = kept.flatMap((answer) => (answer.deck === deck ? [answer.card] : []));
      schedules.set(deck.id, await moveCards(db, deck, timeZone, cards));
    }
    return answers.map(({ clientId, card }, i) => {
      const deck = deckOf[i];
      if (!deck) return { clientId, card, status: 'unknown', schedule: null };
      const schedule = schedules.get(deck.id)?.get(card) ?? null;
      return { clientId, card, status: saved.has(clientId) ? 'saved' : 'duplicate', schedule };
    });
  });
}

/** Takes back an answer that no Anki has come for. Null when there is no such answer. */
export async function undoAnswer(
  dataSource: DataSource,
  userId: number,
  clientId: string,
): Promise<{ card: number; schedule: StudySchedule | null } | null> {
  const { timeZone } = await loadStudySettings(dataSource, userId);
  return changeStudy(dataSource, userId, async (db) => {
    const [answer]: Array<{ card_id: string; deck_id: number; claimed_at: Date | null }> = await db.query(
      `SELECT card_id, deck_id, claimed_at FROM "AnkiReview" WHERE user_id = $1 AND client_id = $2 FOR UPDATE`,
      [userId, clientId],
    );
    const [deck] = answer ? await loadDecks(db, userId, answer.deck_id) : [];
    if (!deck || !answer) return null;
    if (answer.claimed_at || deck.leaving) throw new DuplicateKeyError('It is already in Anki, or on its card here');
    await db.query(
      `UPDATE "AnkiReview" SET undone_at = now() WHERE user_id = $1 AND client_id = $2 AND undone_at IS NULL`,
      [userId, clientId],
    );
    const card = Number(answer.card_id);
    return { card, schedule: (await moveCards(db, deck, timeZone, [card])).get(card) ?? null };
  });
}

/** Whether an Anki may have the cards of the deck: it sent it last, or has one of that name, like the reader's other
 * computer. Any may when none of theirs does. */
async function mayHave(db: Db, userId: number, linkId: string, deck: Deck): Promise<boolean> {
  const [row]: Array<{ here: boolean }> = await db.query(
    `SELECT COALESCE(bool_or(l.id = $2), true) AS here FROM ${LINKED}
      WHERE l.user_id = $1 AND (l.id = $3 OR l.collection->'decks' ? $4)`,
    [userId, linkId, deck.linkId, deck.name],
  );
  return row?.here ?? true;
}

/** The reader leaves the review: Anki does not have to wait for more. */
export async function endAnswering(db: Db, userId: number): Promise<void> {
  await db.query(`UPDATE "AnkiDeck" SET done_at = now() WHERE user_id = $1`, [userId]);
}

/** Seconds that a reader who is answering may still go on, for all that is known. Null when they are not. */
async function stillAnswering(db: Db, decks: readonly number[]): Promise<number | null> {
  const [row]: Array<{ wait: number | null }> = await db.query(
    `SELECT ceil(EXTRACT(epoch FROM max(r.created_at) - now()) + $2)::int AS wait
       FROM "AnkiReview" r JOIN "AnkiDeck" d ON d.id = r.deck_id
      WHERE r.deck_id = ANY($1::int[]) AND r.taken_at IS NULL AND r.refused IS NULL AND (d.done_at IS NULL OR r.created_at > d.done_at)`,
    [decks, PAUSE],
  );
  return row?.wait && row.wait > 0 ? row.wait : null;
}

/** The decks whose answers an Anki may take. Of one that has just been chosen, it first has to be known which one it is. */
async function decksFor(db: Db, userId: number, linkId: string): Promise<number[]> {
  const known = (await loadDecks(db, userId)).filter(({ ankiId, leaving }) => ankiId !== null && !leaving);
  const here = await Promise.all(known.map((deck) => mayHave(db, userId, linkId, deck)));
  return known.flatMap(({ id }, i) => (here[i] ? [id] : []));
}

/**
 * The next answers for an Anki, to any of its decks, which has ten minutes to say what became of them or they are offered again. They go
 * together, once the reader stops: until then each one can be undone here. With `all` they do not wait.
 */
export async function claimAnswers(db: Db, userId: number, linkId: string, all: boolean): Promise<AnkiDeckDelivery> {
  if (await isOnHold(db)) return { answers: [], wait: null };
  const decks = await decksFor(db, userId, linkId);
  if (decks.length === 0) return { answers: [], wait: null };
  const wait = all ? null : await stillAnswering(db, decks);
  if (wait) return { answers: [], wait };
  const rows: Array<{
    client_id: string;
    card_id: string;
    reviewed_at: Date;
    rating: StudyRating;
    interval: number;
    duration_ms: number;
  }> = await db.query(
    `WITH free AS (
       SELECT client_id FROM "AnkiReview"
        WHERE deck_id = ANY($2::int[]) AND ${WAITING}
          AND (claimed_at IS NULL OR claimed_at < now() - interval '10 minutes')
        ORDER BY reviewed_at, client_id LIMIT $3 FOR UPDATE SKIP LOCKED
     ), taken AS (
       UPDATE "AnkiReview" r SET claimed_at = now() FROM free
        WHERE r.user_id = $1 AND r.client_id = free.client_id RETURNING r.*
     ) SELECT client_id, card_id, reviewed_at, rating, interval, duration_ms FROM taken ORDER BY reviewed_at, client_id`,
    [userId, decks, DELIVERY],
  );
  const answers = rows.map(({ client_id, card_id, reviewed_at, rating, interval, duration_ms }) => ({
    id: client_id,
    card: Number(card_id),
    at: reviewed_at.getTime(),
    rating,
    interval,
    steps: interval < 0,
    ms: duration_ms,
  }));
  return { answers, wait: null };
}

/**
 * What became of the answers an Anki took. Saying it again changes nothing. Only the Anki that sent the deck last knows
 * that a card is gone: another one may not have it yet, and what it does not write is offered again.
 */
export async function finishAnswers(
  db: Db,
  userId: number,
  linkId: string,
  results: readonly AnkiDeckAnswerResult[],
): Promise<void> {
  await db.query(
    `UPDATE "AnkiReview" r
        SET row_id = a.row_id, refused = a.refused, taken_at = CASE WHEN a.refused IS NULL THEN clock_timestamp() END,
            taken_by = CASE WHEN a.refused IS NULL THEN $5::uuid END
       FROM unnest($2::uuid[], $3::bigint[], $4::text[]) AS a(client_id, row_id, refused)
      WHERE r.user_id = $1 AND r.client_id = a.client_id AND r.claimed_at IS NOT NULL
        AND r.taken_at IS NULL AND r.refused IS NULL
        AND (a.refused IS NULL OR EXISTS (SELECT 1 FROM "AnkiDeck" d WHERE d.id = r.deck_id AND d.link_id = $5::uuid))`,
    [
      userId,
      results.map(({ id }) => id),
      results.map((result) => ('row' in result ? result.row : null)),
      results.map((result) => ('refused' in result ? result.refused : null)),
      linkId,
    ],
  );
}

/** Forgets the answers that did not get to Anki. The others are the reader's history. */
export async function dropUnsent(db: Db, deckId: number): Promise<void> {
  await db.query(`DELETE FROM "AnkiReview" WHERE deck_id = $1 AND taken_at IS NULL`, [deckId]);
}

/** The answers of a reader, for the export of their account. */
export async function allAnswers(db: Db, userId: number, limit: number): Promise<Array<Record<string, unknown>>> {
  return db.query(
    `SELECT card_id::float8 AS "card", rating, reviewed_at AS "reviewedAt", duration_ms AS "durationMs", interval,
            undone_at AS "undoneAt", taken_at AS "takenAt", refused
       FROM "AnkiReview" WHERE user_id = $1 ORDER BY reviewed_at, client_id LIMIT $2`,
    [userId, limit],
  );
}
