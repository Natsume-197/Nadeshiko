import type { DataSource, EntityManager } from 'typeorm';
import type { ImportSource } from '@brigadasos/nadeshiko-shared/studyImport';
import { InvalidRequestError } from '@app/errors';
import { CARD_COLUMNS, keyOfRow, saveSchedules, type StudyCardRow } from '../cards';
import { changeStudy } from '../db';
import { loadByDeck, type ByDeck } from '../decks';
import { rebuildCards } from '../reviews';
import { loadStudySettings } from '../settings';
import { findImport, type FilledCard, type ImportBefore } from './batches';
import { returnDeck } from './keep';
import { keepDate } from './plan';
import { settingsAfterImportUndo, takeBackSettings } from './settings';
import { takeBackWords } from './vocabulary';

/** Taking an import back: everything it brought goes, and what the reader did since stays. */

/** Cards that go in one transaction. */
const STEP_CARDS = 500;

/** Marks the import as taken back, which also stops the job that is still bringing it in. */
async function beginUndo(
  db: EntityManager,
  userId: number,
  id: number,
): Promise<{ before: ImportBefore; source: ImportSource } | null> {
  const [begun]: Array<{ before: ImportBefore; source: ImportSource }> = await db.query(
    `WITH u AS (
       UPDATE "StudyBatch" SET status = 'undone', error = NULL, updated_at = now()
        WHERE id = $2 AND user_id = $1 AND kind = 'import' AND before IS NOT NULL AND undone_at IS NULL
       RETURNING before, summary->>'source' AS source
     ) SELECT * FROM u`,
    [userId, id],
  );
  return begun ?? null;
}

/**
 * Takes the import's answers off these cards. The ones that only it had brought go with them, and the others are left
 * where the rest of their history says.
 */
async function takeBackCards(
  db: EntityManager,
  userId: number,
  id: number,
  cardIds: readonly string[],
  rules: ByDeck,
): Promise<void> {
  await db.query('DELETE FROM "StudyReview" WHERE batch_id = $1 AND card_id = ANY($2::bigint[])', [id, cardIds]);
  // Two imports can meet in a card: the last one to be taken back takes it away.
  await db.query(
    `DELETE FROM "StudyCard" c
      WHERE c.id = ANY($2::bigint[])
        AND c.batch_id IN (SELECT b.id FROM "StudyBatch" b WHERE b.user_id = $1 AND b.status = 'undone')
        AND NOT EXISTS (SELECT 1 FROM "StudyReview" r WHERE r.card_id = c.id AND r.undone_at IS NULL)`,
    [userId, cardIds],
  );
  const left: StudyCardRow[] = await db.query(
    `SELECT ${CARD_COLUMNS} FROM "StudyCard" c WHERE c.id = ANY($1::bigint[])`,
    [cardIds],
  );
  const rebuilt = await rebuildCards(db, userId, left, rules);
  await saveSchedules(
    db,
    left.flatMap((row) => {
      const schedule = rebuilt.get(keyOfRow(row));
      const kept = schedule && keepDate(row, schedule);
      return kept && kept.dueAt !== schedule.dueAt ? [{ id: row.id, schedule: kept }] : [];
    }),
  );
}

/** Empties the texts the import filled in, unless the reader has written others, and deletes what it brought back. */
async function takeBackFilled(db: EntityManager, cards: readonly FilledCard[]): Promise<void> {
  if (cards.length === 0) return;
  await db.query(
    `UPDATE "StudyCard" c
        SET meaning = CASE WHEN left(md5(c.meaning), 8) = v.meaning THEN NULL ELSE c.meaning END,
            note = CASE WHEN left(md5(c.note), 8) = v.note THEN NULL ELSE c.note END,
            removed_at = COALESCE(c.removed_at, v.removed_at),
            deck_id = CASE WHEN v.moved THEN (SELECT d.id FROM "StudyDeck" d WHERE d.id = v.deck_id) ELSE c.deck_id END
       FROM unnest($1::bigint[], $2::text[], $3::text[], $4::timestamptz[], $5::boolean[], $6::int[])
              AS v(id, meaning, note, removed_at, moved, deck_id)
      WHERE c.id = v.id`,
    [
      cards.map(([id]) => id),
      cards.map((card) => card[1]),
      cards.map((card) => card[2]),
      cards.map((card) => card[3]),
      cards.map((card) => card[4] !== undefined),
      cards.map((card) => card[4] ?? null),
    ],
  );
}

/** Takes an import back. Safe to repeat: one that was cut off goes on with what is left. */
export async function undoImport(dataSource: DataSource, userId: number, id: number): Promise<void> {
  const begun = await changeStudy(dataSource, userId, async (db) => {
    const found = await beginUndo(db, userId, id);
    // When their Anki cannot have its deck back, nothing is taken away.
    if (found?.before.left) await returnDeck(db, userId, found.before.left);
    if (found) await db.query('DELETE FROM "AnkiKeptCard" WHERE batch_id = $1', [id]);
    return found;
  });
  if (!begun) {
    const { status } = await findImport(dataSource, userId, id);
    if (status === 'undone') return;
    throw new InvalidRequestError('This import has brought nothing in');
  }
  const { before, source } = begun;
  // Rebuild on the clock take-back will restore. The imported dayStartHour is still stored until then.
  const restored = settingsAfterImportUndo(await loadStudySettings(dataSource, userId), before.settings);
  const rules = await loadByDeck(dataSource, userId, restored);
  const touched: Array<{ id: string }> = await dataSource.query(
    `SELECT card_id AS id FROM "StudyReview" WHERE batch_id = $1
      UNION SELECT id FROM "StudyCard" WHERE batch_id = $1`,
    [id],
  );
  for (let from = 0; from < touched.length; from += STEP_CARDS) {
    const cardIds = touched.slice(from, from + STEP_CARDS).map((card) => card.id);
    await changeStudy(dataSource, userId, (db) => takeBackCards(db, userId, id, cardIds, rules));
  }
  await changeStudy(dataSource, userId, async (db) => {
    // Of the cards that stay.
    await db.query('DELETE FROM "StudyOwnScene" WHERE batch_id = $1', [id]);
    await takeBackFilled(db, before.cards ?? []);
    await takeBackWords(db, userId, source, before.words ?? []);
    await db.query(
      `DELETE FROM "StudyDeck" d WHERE d.user_id = $1 AND d.id = ANY($2::int[])
          AND NOT EXISTS (SELECT 1 FROM "StudyCard" c WHERE c.deck_id = d.id)
          AND NOT EXISTS (SELECT 1 FROM "StudySource" s WHERE s.deck_id = d.id)`,
      [userId, before.decks ?? []],
    );
    // After the cards, which were rebuilt on the settings take-back is about to restore.
    if (before.settings) await takeBackSettings(db, userId, before.settings);
    await db.query('UPDATE "StudySettings" SET weights_checked_at = NULL WHERE user_id = $1', [userId]);
    await db.query('DELETE FROM "StudyImportRow" WHERE batch_id = $1', [id]);
    await db.query(`UPDATE "StudyBatch" SET undone_at = now(), before = '{}' WHERE id = $1`, [id]);
  });
}
