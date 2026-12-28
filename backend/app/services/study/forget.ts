import type { DataSource } from 'typeorm';
import { changeStudy, type Db, sqlTime } from './db';

/**
 * The history that a reader clears. Its answers stop counting in their calendar, their days in a row and their figures, and
 * wait a month in case they want them back. The cards stay as they are, with their dates and what they had learned, and so
 * do the limits of the day: today's new words are not given twice.
 */

/** Clears all of it, with what their Anki has told until now. Answers with the moment, which is what brings it back. */
export async function forgetHistory(dataSource: DataSource, userId: number): Promise<{ at: number }> {
  return changeStudy(dataSource, userId, async (db) => {
    const at = Date.now();
    for (const table of ['StudyReview', 'AnkiReview']) {
      await db.query(`UPDATE "${table}" SET forgotten_at = $2 WHERE user_id = $1 AND forgotten_at IS NULL`, [
        userId,
        sqlTime(at),
      ]);
    }
    await db.query(
      `UPDATE "AnkiDeck" SET forgotten_at = array_append(forgotten_at, $2::timestamptz) WHERE user_id = $1`,
      [userId, sqlTime(at)],
    );
    return { at };
  });
}

/** Brings back what was cleared at a moment. */
export async function rememberAt(db: Db, userId: number, at: string | null): Promise<void> {
  for (const table of ['StudyReview', 'AnkiReview']) {
    await db.query(`UPDATE "${table}" SET forgotten_at = NULL WHERE user_id = $1 AND forgotten_at = $2::timestamptz`, [
      userId,
      at,
    ]);
  }
  await db.query(
    `UPDATE "AnkiDeck" SET forgotten_at = array_remove(forgotten_at, $2::timestamptz) WHERE user_id = $1`,
    [userId, at],
  );
}
export const rememberHistory = (dataSource: DataSource, userId: number, at: number): Promise<void> =>
  changeStudy(dataSource, userId, (db) => rememberAt(db, userId, sqlTime(at)));

/** The cards here whose words are in a deck of their Anki: what was answered there to them counts with that deck. */
export async function cardsOfAnkiDeck(db: Db, userId: number, ankiDeckId: number): Promise<string[]> {
  const rows: Array<{ id: string }> = await db.query(
    `SELECT DISTINCT c.id FROM "AnkiEntry" e JOIN "StudyCard" c ON c.user_id = $1 AND c.word_id = e.word_id AND c.kind = 0
      WHERE e.deck_id = $2`,
    [userId, ankiDeckId],
  );
  return rows.map(({ id }) => id);
}

/** Clears the history of a deck that goes away in this same change, before its cards leave it. `anki` is the deck of their
 * Anki that it had, with its `cardsOfAnkiDeck`. */
export async function forgetDeck(
  db: Db,
  userId: number,
  deckId: number,
  anki: { id: number; cards: readonly string[] } | null,
): Promise<void> {
  await db.query(
    `UPDATE "StudyReview" SET forgotten_at = now()
      WHERE user_id = $1 AND forgotten_at IS NULL
        AND (card_id IN (SELECT id FROM "StudyCard" WHERE user_id = $1 AND deck_id = $2)
             OR origin <> 0 AND card_id = ANY($3::bigint[]))`,
    [userId, deckId, anki?.cards ?? []],
  );
  if (!anki) return;
  await db.query(
    `UPDATE "AnkiReview" SET forgotten_at = now() WHERE user_id = $1 AND deck_id = $2 AND forgotten_at IS NULL`,
    [userId, anki.id],
  );
}

/** Deletes for good what was cleared a month ago. The last answer of a card stays, out of every figure: its date comes from
 * it. So do the ones that a deck of their Anki has yet to take. */
export async function clearForgotten(db: Db): Promise<void> {
  const old = `r.forgotten_at < now() - interval '30 days'`;
  await db.query(
    `DELETE FROM "StudyReview" r WHERE ${old}
        AND (r.undone_at IS NOT NULL
             OR EXISTS (SELECT 1 FROM "StudyReview" later
                         WHERE later.card_id = r.card_id AND later.undone_at IS NULL
                           AND (later.reviewed_at, later.client_id) > (r.reviewed_at, r.client_id)))`,
  );
  await db.query(
    `DELETE FROM "AnkiReview" r WHERE ${old} AND NOT EXISTS (SELECT 1 FROM "AnkiDeck" d WHERE d.id = r.deck_id)`,
  );
}
