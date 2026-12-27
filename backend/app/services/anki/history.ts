import type { DataSource } from 'typeorm';
import type { AnkiCardsQuery } from '@brigadasos/nadeshiko-shared/ankiAddon';
import type { ImportedCard, ImportStart, StudyImport } from '@brigadasos/nadeshiko-shared/studyImport';
import { NotFoundError } from '@app/errors';
import type { Db } from '@app/services/study/db';
import { addImportCards, beginCheck, cancelImport, startImport } from '@app/services/study/import/batches';
import { startImportJob } from '@app/workers/studyImportQueue';
import { LINKED } from './links';

/**
 * Bringing the whole history of an Anki. The reader's wish waits on every Anki they have linked. The first one to start
 * keeps it, with the import it sends the cards to, until all of them are here: if it dies half way, it finds its wish
 * again and starts over. From then on it is an import like any other, which the reader looks at and confirms.
 */

export async function askHistory(db: Db, userId: number, wish: AnkiCardsQuery): Promise<void> {
  const asked: unknown[] = await db.query(
    `WITH asked AS (
       UPDATE "AnkiLink" SET history = $2::jsonb WHERE id IN (SELECT l.id FROM ${LINKED} WHERE l.user_id = $1) RETURNING 1
     ) SELECT 1 FROM asked`,
    [userId, JSON.stringify(wish)],
  );
  if (asked.length === 0) throw new NotFoundError('No Anki is linked');
}

/**
 * What the reader asked this Anki for, if anything. It waits while they are busy with the cards of another app, because an
 * import that begins gives up the one before it.
 */
export async function historyOfLink(db: Db, linkId: string): Promise<AnkiCardsQuery | null> {
  const [link]: Array<{ history: AnkiCardsQuery | null }> = await db.query(
    `SELECT l.history - 'import' AS history FROM "AnkiLink" l
      WHERE l.id = $1 AND NOT EXISTS (
              SELECT 1 FROM "StudyBatch" b
               WHERE b.user_id = l.user_id AND b.kind = 'import' AND b.updated_at > now() - interval '1 hour'
                 AND b.status IN ('receiving', 'checking', 'ready', 'applying')
                 AND b.id::text IS DISTINCT FROM l.history->>'import'
            )`,
    [linkId],
  );
  return link?.history ?? null;
}

/** The reader no longer wants it, or not from this Anki: what had arrived goes too. */
export async function forgetHistory(db: Db, userId: number, linkId: string | null = null): Promise<void> {
  const begun: Array<{ id: number }> = await db.query(
    `WITH wish AS (
       SELECT id, history->>'import' AS import FROM "AnkiLink"
        WHERE user_id = $1 AND id = COALESCE($2, id) AND history IS NOT NULL FOR UPDATE
     ), forgotten AS (UPDATE "AnkiLink" SET history = NULL WHERE id IN (SELECT id FROM wish))
     SELECT b.id FROM wish JOIN "StudyBatch" b ON b.id = wish.import::int AND b.status = 'receiving'`,
    [userId, linkId],
  );
  for (const { id } of begun) await cancelImport(db, userId, Number(id));
}

export async function startHistory(
  dataSource: DataSource,
  userId: number,
  linkId: string,
  start: ImportStart,
): Promise<StudyImport> {
  const mine: unknown[] = await dataSource.query(
    `WITH wish AS (SELECT id FROM "AnkiLink" WHERE user_id = $1 AND history IS NOT NULL ORDER BY id FOR UPDATE),
          mine AS (SELECT id FROM wish WHERE id = $2),
          others AS (UPDATE "AnkiLink" SET history = NULL
                      WHERE id IN (SELECT id FROM wish) AND id <> $2 AND EXISTS (SELECT 1 FROM mine))
     SELECT 1 FROM mine`,
    [userId, linkId],
  );
  if (mine.length === 0) throw new NotFoundError('Nobody asked for this history');
  const started = await startImport(dataSource, userId, start);
  // The import remembers its decks: from then on, the answers of every day come from them too.
  await dataSource.query(
    `WITH wish AS (
       UPDATE "AnkiLink" SET history = history || jsonb_build_object('import', $2::text)
        WHERE id = $1 AND history IS NOT NULL RETURNING history - 'import' AS decks
     ) UPDATE "StudyBatch" b SET summary = b.summary || jsonb_build_object('from', wish.decks)
         FROM wish WHERE b.id = $2::int`,
    [linkId, started.id],
  );
  return started;
}

/** An Anki only writes to the import it was asked for, and only while the reader wants it. */
async function assertHistory(db: Db, linkId: string, importId: number): Promise<void> {
  const rows: unknown[] = await db.query(`SELECT 1 FROM "AnkiLink" WHERE id = $1 AND history->>'import' = $2::text`, [
    linkId,
    String(importId),
  ]);
  if (rows.length === 0) throw new NotFoundError('Nobody asked for this history');
}

export async function addHistoryCards(
  db: Db,
  userId: number,
  linkId: string,
  importId: number,
  from: number,
  cards: readonly ImportedCard[],
): Promise<void> {
  await assertHistory(db, linkId, importId);
  await addImportCards(db, userId, importId, from, cards);
}

/** All the cards are here: a job looks at them, and the wish is fulfilled. */
export async function endHistory(db: Db, userId: number, linkId: string, importId: number): Promise<void> {
  await assertHistory(db, linkId, importId);
  if (await beginCheck(db, userId, importId)) await startImportJob(importId, 'check');
  await db.query(`UPDATE "AnkiLink" SET history = NULL WHERE id = $1`, [linkId]);
}
