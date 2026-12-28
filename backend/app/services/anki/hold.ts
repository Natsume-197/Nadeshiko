import type { Db } from '@app/services/study/db';

/**
 * The administrators' switch for what goes into the Ankis of the readers. While it is on hold, the site gives none of them
 * anything to write, whatever version of the add-on asks, and all of it waits here. How it is gets asked each time and is
 * never remembered: every server has to stop at once.
 */

/** For the condition of a query. */
export const ON_HOLD = 'EXISTS (SELECT 1 FROM "AnkiHold")';

export async function isOnHold(db: Db): Promise<boolean> {
  const rows: unknown[] = await db.query('SELECT 1 FROM "AnkiHold"');
  return rows.length > 0;
}
