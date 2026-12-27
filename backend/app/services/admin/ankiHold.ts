import type { DataSource } from 'typeorm';
import type { AnkiHold } from '@brigadasos/nadeshiko-shared/ankiAddon';
import { WAITING } from '@app/services/anki/deck/deck';
import type { Db } from '@app/services/study/db';
import { recordAdminAction } from './auditLog';

/** The switch for what goes into the Ankis of the readers, as an administrator sees it and moves it. */

export async function loadHold(db: Db): Promise<AnkiHold> {
  const [hold]: Array<{ since: Date; by: string | null }> = await db.query(
    `SELECT h.since, u.username AS by FROM "AnkiHold" h LEFT JOIN "User" u ON u.id = h.admin_id`,
  );
  const [waiting]: Array<Pick<AnkiHold, 'answers' | 'notes' | 'readers'>> = await db.query(
    `SELECT count(*) FILTER (WHERE is_answer)::int AS answers, count(*) FILTER (WHERE NOT is_answer)::int AS notes,
            count(DISTINCT user_id)::int AS readers
       FROM (SELECT user_id, true AS is_answer FROM "AnkiReview" WHERE ${WAITING}
             UNION ALL SELECT user_id, false FROM "AnkiOutbox" WHERE done_at IS NULL) w`,
  );
  const [last]: Array<{ at: Date | null }> = await db.query(
    `SELECT GREATEST((SELECT max(taken_at) FROM "AnkiReview"),
                     (SELECT max(done_at) FROM "AnkiOutbox" WHERE error IS NULL)) AS at`,
  );
  return {
    onHold: hold !== undefined,
    since: hold?.since.getTime() ?? null,
    by: hold?.by ?? null,
    ...(waiting ?? { answers: 0, notes: 0, readers: 0 }),
    lastAt: last?.at?.getTime() ?? null,
  };
}

/** Doing it again changes nothing: it goes on being whose it was, and since when. */
export async function setHold(dataSource: DataSource, adminId: number, onHold: boolean): Promise<void> {
  const changed: unknown[] = onHold
    ? await dataSource.query(`INSERT INTO "AnkiHold" (admin_id) VALUES ($1) ON CONFLICT DO NOTHING RETURNING 1`, [
        adminId,
      ])
    : await dataSource.query(`WITH ended AS (DELETE FROM "AnkiHold" RETURNING 1) SELECT 1 FROM ended`);
  if (changed.length > 0) {
    await recordAdminAction({ actorId: adminId, action: onHold ? 'anki.stopped' : 'anki.resumed' });
  }
}
