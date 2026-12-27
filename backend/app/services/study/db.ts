import type { DataSource, EntityManager } from 'typeorm';
import { RateLimitExceededError } from '@app/errors';

export type Db = Pick<DataSource | EntityManager, 'query'>;

/** A moment as Postgres takes it. */
export const sqlTime = (ms: number | null): string | null => (ms === null ? null : new Date(ms).toISOString());

/** Far more than a reader's devices send at once. */
const MAX_WAITING = 50;
/** The last change of each reader still going, and how many there are. */
const turns = new Map<number, { last: Promise<unknown>; count: number }>();

/**
 * Runs a change to a reader's cards in a transaction, one at a time: two writers at once would undo each other's work.
 * They wait here first, because one waiting inside Postgres holds a connection that other readers need. The lock is for
 * the ones in another process. Inside `change`, use only the `db` it is given, and never another `changeStudy`.
 */
export async function changeStudy<T>(
  dataSource: DataSource,
  userId: number,
  change: (db: EntityManager) => Promise<T>,
): Promise<T> {
  const turn = turns.get(userId) ?? { last: Promise.resolve(), count: 0 };
  if (turn.count >= MAX_WAITING) throw new RateLimitExceededError('Too many changes at once. Try again in a moment.');
  const run = turn.last.then(() =>
    dataSource.transaction(async (db) => {
      await db.query(`SELECT pg_advisory_xact_lock(hashtext('study'), $1)`, [userId]);
      return change(db);
    }),
  );
  turn.count += 1;
  turn.last = run.catch(() => undefined);
  turns.set(userId, turn);
  try {
    return await run;
  } finally {
    turn.count -= 1;
    if (turn.count === 0) turns.delete(userId);
  }
}
