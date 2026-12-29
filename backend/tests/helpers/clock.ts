import { onTestFinished, vi } from 'vitest';
import { TestDataSource } from './setup';

/** Gives the API and its queries a clock of their own, for the rest of the test: `now()` looks here before in Postgres.
 * What a table fills in by itself keeps the real one, so the time has to be one to come. */
export async function startClock(at: number): Promise<void> {
  vi.useFakeTimers({ toFake: ['Date'], now: at });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  await TestDataSource.query(`CREATE SCHEMA clock`);
  await TestDataSource.query(
    `CREATE FUNCTION clock.now() RETURNS timestamptz LANGUAGE sql STABLE
       AS $$ SELECT pg_catalog.current_setting('clock.now')::pg_catalog.timestamptz $$`,
  );
  await TestDataSource.query(`SET LOCAL search_path TO clock, public, pg_catalog`);
  // With tables that have just been filled, Postgres takes longer to compile a query than to run it.
  await TestDataSource.query(`SET LOCAL jit TO off`);
  await setClock(at);
}

export async function setClock(at: number): Promise<void> {
  vi.setSystemTime(at);
  await TestDataSource.query(`SELECT set_config('clock.now', $1, true)`, [new Date(at).toISOString()]);
}
