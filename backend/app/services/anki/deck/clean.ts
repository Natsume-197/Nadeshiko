import type { DataSource } from 'typeorm';
import { sweepTrash } from './files';

/** Every night: what nobody uses of the readers' decks. */
export async function cleanDecks(dataSource: DataSource): Promise<void> {
  // Files that the last deliveries of their Anki do not name any more.
  await dataSource.query(
    `DELETE FROM "AnkiFile" f USING "AnkiDeck" d
      WHERE d.id = f.deck_id AND f.used_at < d.sent_at - interval '14 days'`,
  );
  // Decks whose Anki has not come for two months, and what came of one that never got here whole. The reader's answers
  // stay, and so does the list of their words.
  await dataSource.transaction(async (db) => {
    const idle: Array<{ id: number }> = await db.query(
      `WITH idle AS (
         UPDATE "AnkiDeck" SET status = 'paused', problems = '{"idle": true}', rules = NULL, days = NULL, sent_at = NULL
          WHERE sent_at < now() - interval '60 days' RETURNING id
       ), cut AS (
         SELECT id FROM "AnkiDeck" WHERE sent_at IS NULL AND created_at < now() - interval '60 days' FOR NO KEY UPDATE
       ) SELECT id FROM idle UNION ALL SELECT id FROM cut`,
    );
    const ids = idle.map(({ id }) => id);
    for (const table of ['AnkiCard', 'AnkiStyle', 'AnkiFile']) {
      await db.query(`DELETE FROM "${table}" WHERE deck_id = ANY($1::int[])`, [ids]);
    }
  });
  await sweepTrash(dataSource);
}
