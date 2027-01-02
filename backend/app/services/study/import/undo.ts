import type { DataSource, EntityManager } from 'typeorm';
import type { ImportSource } from '@brigadasos/nadeshiko-shared/studyImport';
import { InvalidRequestError } from '@app/errors';
import { recomputeUserVocabulary } from '@app/services/vocabulary/repository';
import { CARD_COLUMNS, keyOfRow, saveSchedules, type StudyCardRow } from '../cards';
import { changeStudy } from '../db';
import { loadByDeck, type ByDeck } from '../decks';
import { rebuildCards } from '../reviews';
import { loadStudySettings } from '../settings';
import { findImport, type FilledCard, type ImportBefore } from './batches';
import { returnDeck } from './keep';
import { keepDate } from './plan';
import { clearLooks, takeBackLooks } from '../own/looks';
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
 * What this import had given to the cards that a later one has brought back since is of that one from now on, and goes
 * with it. Returns the import that each of those cards is of.
 */
async function handOver(db: EntityManager, userId: number, id: number): Promise<Map<string, string>> {
  const back: Array<{ id: string; batch_id: string }> = await db.query(
    `WITH back AS (
       SELECT (f->>0)::bigint AS id, max(b.id) AS batch_id
         FROM "StudyBatch" b, jsonb_array_elements(b.before->'cards') f
        WHERE b.user_id = $1 AND b.id > $2 AND b.kind = 'import' AND b.status <> 'undone' AND f->>3 IS NOT NULL
        GROUP BY 1
     ), answers AS (
       UPDATE "StudyReview" r SET batch_id = back.batch_id FROM back WHERE r.card_id = back.id AND r.batch_id = $2
     ), scenes AS (
       UPDATE "StudyOwnScene" o SET batch_id = back.batch_id FROM back WHERE o.card_id = back.id AND o.batch_id = $2
     ), cards AS (
       UPDATE "StudyCard" c SET batch_id = back.batch_id FROM back WHERE c.id = back.id AND c.batch_id = $2
     ) SELECT id, batch_id FROM back`,
    [userId, id],
  );
  return new Map(back.map((card) => [card.id, card.batch_id]));
}

/** The same with what it wrote down to take them back, which goes before what that one did. */
async function handOverFilled(
  db: EntityManager,
  cards: ReadonlyArray<[batch: string, card: FilledCard]>,
): Promise<void> {
  if (cards.length === 0) return;
  await db.query(
    `UPDATE "StudyBatch" b SET before = jsonb_set(b.before, '{cards}', v.cards || (b.before->'cards'))
       FROM (SELECT batch_id, jsonb_agg(card ORDER BY n) AS cards
               FROM unnest($1::bigint[], $2::jsonb[]) WITH ORDINALITY AS f(batch_id, card, n) GROUP BY batch_id) v
      WHERE b.id = v.batch_id`,
    [cards.map(([batch]) => batch), cards.map(([, card]) => JSON.stringify(card))],
  );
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
  await handOver(db, userId, id);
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

/** Empties the texts the import filled in, unless the reader has written others, and deletes what it brought back, which
 * says again what it did. A card can have been filled in more than once: when it came, with what its deck had of its own,
 * and by an earlier import that was taken back before. The first time says what there was. */
async function takeBackFilled(db: EntityManager, cards: readonly FilledCard[]): Promise<void> {
  if (cards.length === 0) return;
  await db.query(
    `UPDATE "StudyCard" c
        SET meaning = CASE WHEN c.meaning IS NULL OR left(md5(c.meaning), 8) = ANY(v.meanings) THEN v.meaning_before
                           ELSE c.meaning END,
            note = CASE WHEN c.note IS NULL OR left(md5(c.note), 8) = ANY(v.notes) THEN v.note_before ELSE c.note END,
            removed_at = COALESCE(c.removed_at, v.removed_at),
            deck_id = CASE WHEN v.moved THEN (SELECT d.id FROM "StudyDeck" d WHERE d.id = v.deck_id) ELSE c.deck_id END
       FROM (SELECT id, array_agg(meaning) AS meanings, array_agg(note) AS notes, bool_or(moved) AS moved,
                    (array_agg(removed_at ORDER BY n) FILTER (WHERE removed_at IS NOT NULL))[1] AS removed_at,
                    (array_agg(deck_id ORDER BY n) FILTER (WHERE moved))[1] AS deck_id,
                    (array_agg(meaning_before ORDER BY n)
                       FILTER (WHERE COALESCE(meaning, meaning_before) IS NOT NULL))[1] AS meaning_before,
                    (array_agg(note_before ORDER BY n)
                       FILTER (WHERE COALESCE(note, note_before) IS NOT NULL))[1] AS note_before
               FROM unnest($1::bigint[], $2::text[], $3::text[], $4::timestamptz[], $5::boolean[], $6::int[],
                           $7::text[], $8::text[]) WITH ORDINALITY
                      AS f(id, meaning, note, removed_at, moved, deck_id, meaning_before, note_before, n)
              GROUP BY id) v
      WHERE c.id = v.id`,
    [
      cards.map(([id]) => id),
      cards.map((card) => card[1]),
      cards.map((card) => card[2]),
      cards.map((card) => card[3]),
      cards.map((card) => card[4] !== undefined),
      cards.map((card) => card[4] ?? null),
      cards.map((card) => card[5] ?? null),
      cards.map((card) => card[6] ?? null),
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
    const { cards = [] } = before;
    const since = await handOver(db, userId, id);
    await handOverFilled(
      db,
      cards.flatMap((card) => {
        const batch = since.get(card[0]);
        return batch === undefined ? [] : [[batch, card]];
      }),
    );
    // Of the cards that stay.
    await db.query('DELETE FROM "StudyOwnScene" WHERE batch_id = $1', [id]);
    await takeBackLooks(db, id, [...since.keys()]);
    await takeBackFilled(
      db,
      cards.filter(([card]) => !since.has(card)),
    );
    await takeBackWords(db, userId, source, before.words ?? []);
    const restoredMarks = before.marks ?? [];
    if (restoredMarks.length > 0) {
      await db.query(
        `INSERT INTO "UserVocabularyMark" (user_id, word_id, state, updated_at)
         SELECT $1, v.word_id, v.state, v.updated_at
           FROM unnest($2::int[], $3::smallint[], $4::timestamptz[]) AS v(word_id, state, updated_at)
         ON CONFLICT (user_id, word_id) DO NOTHING`,
        [
          userId,
          restoredMarks.map(([wordId]) => wordId),
          restoredMarks.map(([, state]) => state),
          restoredMarks.map(([, , updatedAt]) => updatedAt),
        ],
      );
      await recomputeUserVocabulary(db, userId);
    }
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
    await clearLooks(db, userId);
  });
}
