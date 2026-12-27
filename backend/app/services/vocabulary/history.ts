import type { Db } from '@app/services/study/db';

/**
 * How many words a reader has known lately, in `UserWordHistory`: a point for each quarter of an hour in which it changed.
 * A day begins at another hour in each Anki, and always at one of those, so whoever shows them makes the days.
 */

/** A week, the day that is still going, and one more for any time zone. */
const KEPT = "interval '9 days'";

/**
 * Writes down how many they know now. When it is because of what they have set up, such as a first import or a list of
 * words, and not of what they have learned, all of it counts as known from before: the week does not begin with a leap of
 * thousands, and neither do their titles.
 */
export async function noteKnownWords(db: Db, userId: number, known: number, isSetUp: boolean): Promise<void> {
  if (isSetUp) {
    await db.query(
      `UPDATE "UserWordHistory" SET known = GREATEST(0, known + $2::int - (
         SELECT last.known FROM "UserWordHistory" last WHERE last.user_id = $1 ORDER BY last.at DESC LIMIT 1))
        WHERE user_id = $1`,
      [userId, known],
    );
    await db.query(`DELETE FROM "UserTitleProgress" WHERE user_id = $1 AND day < (now() AT TIME ZONE 'UTC')::date`, [
      userId,
    ]);
  }
  await db.query(
    `INSERT INTO "UserWordHistory" (user_id, at, known)
     SELECT $1, date_bin('15 minutes', now(), 'epoch'::timestamptz), $2::int
      WHERE $2::int IS DISTINCT FROM (
        SELECT last.known FROM "UserWordHistory" last WHERE last.user_id = $1 ORDER BY last.at DESC LIMIT 1)
     ON CONFLICT (user_id, at) DO UPDATE SET known = EXCLUDED.known`,
    [userId, known],
  );
  await db.query(
    `DELETE FROM "UserWordHistory" WHERE user_id = $1 AND at < (
       SELECT max(at) FROM "UserWordHistory" WHERE user_id = $1 AND at < now() - ${KEPT})`,
    [userId],
  );
}

/** The points, the oldest first, each with its moment in seconds. */
export async function loadWordHistory(db: Db, userId: number): Promise<Array<[at: number, known: number]>> {
  const rows: Array<{ at: Date; known: number }> = await db.query(
    'SELECT at, known FROM "UserWordHistory" WHERE user_id = $1 ORDER BY at',
    [userId],
  );
  return rows.map(({ at, known }) => [at.getTime() / 1000, known]);
}
