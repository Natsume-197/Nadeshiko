import { describe, expect, it } from 'vitest';
import { changeStudy } from '@app/services/study/db';
import { setupTestSuite, TestDataSource } from '../../helpers/setup';

setupTestSuite();

const READER = 71;
const OTHER = 72;

/** A change that holds its turn until `finish` is called. */
function heldChange(userId: number) {
  let finish = () => {};
  const held = new Promise<void>((resolve) => {
    finish = resolve;
  });
  let begin = () => {};
  const started = new Promise<void>((resolve) => {
    begin = resolve;
  });
  const done = changeStudy(TestDataSource, userId, async () => {
    begin();
    await held;
  });
  return { done, started, finish };
}

describe("changes to one reader's cards", () => {
  it('wait their turn without holding a connection others need', async () => {
    const first = heldChange(READER);
    await first.started;
    const order: number[] = [];
    const rest = Array.from({ length: 30 }, (_, i) =>
      changeStudy(TestDataSource, READER, async () => {
        order.push(i);
      }),
    );

    const [waiting] = await TestDataSource.query(
      `SELECT count(*)::int AS count FROM pg_stat_activity WHERE datname = current_database() AND wait_event = 'advisory'`,
    );
    await changeStudy(TestDataSource, OTHER, async (db) => db.query('SELECT 1'));
    expect(waiting).toEqual({ count: 0 });
    expect(order).toEqual([]);

    first.finish();
    await Promise.all([first.done, ...rest]);
    expect(order).toEqual(Array.from({ length: 30 }, (_, i) => i));
  });

  it('go on after one that failed', async () => {
    const failed = changeStudy(TestDataSource, READER, async () => {
      throw new Error('no');
    });
    const next = changeStudy(TestDataSource, READER, async () => 'done');

    await expect(failed).rejects.toThrow('no');
    await expect(next).resolves.toBe('done');
  });

  it("are refused when far too many pile up, and only that reader's", async () => {
    const first = heldChange(READER);
    await first.started;
    const queued = Array.from({ length: 49 }, () => changeStudy(TestDataSource, READER, async () => {}));

    await expect(changeStudy(TestDataSource, READER, async () => {})).rejects.toMatchObject({ status: 429 });
    await expect(changeStudy(TestDataSource, OTHER, async () => 'fine')).resolves.toBe('fine');

    first.finish();
    await Promise.all([first.done, ...queued]);
    await expect(changeStudy(TestDataSource, READER, async () => 'again')).resolves.toBe('again');
  });
});
