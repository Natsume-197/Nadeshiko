import type { AnkiAbout, AnkiCardsQuery, AnkiLink, AnkiNames } from '@brigadasos/nadeshiko-shared/ankiAddon';
import type { Db } from '@app/services/study/db';

/** The Ankis a reader has linked. Each goes with its key, which can also be deleted in the reader's list of keys. */

const MAX_LINKS = 5;
/** Links whose key still works. */
export const LINKED = `"AnkiLink" l JOIN "apikey" k ON k.id = l.key_id AND k.enabled`;

/** Links an Anki, inside a transaction. Past the most a reader can have, the ones that have not been here for longest
 * go. */
export async function addLink(db: Db, userId: number, keyId: string, about: AnkiAbout): Promise<void> {
  // Two at once would not see each other, and both would stay.
  await db.query(`SELECT 1 FROM "User" WHERE id = $1 FOR NO KEY UPDATE`, [userId]);
  await db.query(`INSERT INTO "AnkiLink" (user_id, key_id, about) VALUES ($1, $2, $3::jsonb)`, [
    userId,
    keyId,
    JSON.stringify(about),
  ]);
  const old: Array<{ id: string }> = await db.query(
    `SELECT l.id FROM ${LINKED} WHERE l.user_id = $1
      ORDER BY COALESCE(l.seen_at, l.created_at) DESC, l.id OFFSET $2`,
    [userId, MAX_LINKS],
  );
  for (const { id } of old) await removeLink(db, userId, id);
}

/** Forgets an Anki and deletes its key. False when the reader has no such Anki. */
export async function removeLink(db: Db, userId: number, id: string): Promise<boolean> {
  const removed: unknown[] = await db.query(
    `WITH key AS (
       DELETE FROM "apikey" WHERE id = (SELECT key_id FROM "AnkiLink" WHERE id = $2 AND user_id = $1) RETURNING 1
     ) SELECT 1 FROM key`,
    [userId, id],
  );
  return removed.length > 0;
}

/** Which Anki a key is of, noting that it was here. */
export async function linkOfKey(db: Db, keyId: string): Promise<string | null> {
  const [link]: Array<{ id: string }> = await db.query(
    `WITH seen AS (
       UPDATE "AnkiLink" SET seen_at = now()
        WHERE key_id = $1 AND (seen_at IS NULL OR seen_at < now() - interval '1 minute')
     ) SELECT id FROM "AnkiLink" WHERE key_id = $1`,
    [keyId],
  );
  return link?.id ?? null;
}

interface LinkRow {
  id: string;
  about: AnkiAbout;
  collection: AnkiNames | null;
  history: (AnkiCardsQuery & { import?: string }) | null;
  created_at: Date;
  seen_at: Date | null;
  words_at: Date | null;
  notes_at: Date | null;
}

export async function listLinks(db: Db, userId: number): Promise<AnkiLink[]> {
  const rows: LinkRow[] = await db.query(
    `SELECT l.id, l.about, l.collection, l.history, l.created_at, l.seen_at, l.words_at, l.notes_at
       FROM ${LINKED} WHERE l.user_id = $1 ORDER BY l.created_at, l.id`,
    [userId],
  );
  return rows.map(({ id, about, collection, history, ...at }) => ({
    id,
    about,
    collection,
    history: history && { ...history, import: history.import ?? null },
    createdAt: at.created_at.getTime(),
    seenAt: at.seen_at?.getTime() ?? null,
    wordsAt: at.words_at?.getTime() ?? null,
    notesAt: at.notes_at?.getTime() ?? null,
  }));
}

/** Keeps the names of what this Anki has, and its versions. */
export async function saveNames(db: Db, linkId: string, names: AnkiNames, about: AnkiAbout): Promise<void> {
  await db.query(`UPDATE "AnkiLink" SET collection = $2::jsonb, about = $3::jsonb WHERE id = $1`, [
    linkId,
    JSON.stringify(names),
    JSON.stringify(about),
  ]);
}

/** Notes that the reader's words have just come from this Anki. */
export async function markWords(db: Db, linkId: string): Promise<void> {
  await db.query(`UPDATE "AnkiLink" SET words_at = now() WHERE id = $1`, [linkId]);
}

/** Clears away what nobody needs any more: old codes, notes that arrived a month ago, and the ones no Anki has come for
 * in a year. */
export async function clearOldLinks(db: Db): Promise<void> {
  await db.query(`DELETE FROM "AnkiLinkCode" WHERE expires_at < now() - interval '1 day'`);
  await db.query(
    `DELETE FROM "AnkiOutbox"
      WHERE done_at < now() - interval '30 days' OR done_at IS NULL AND created_at < now() - interval '1 year'`,
  );
}
