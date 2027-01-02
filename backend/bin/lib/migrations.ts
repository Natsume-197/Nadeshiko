import { setTimeout as sleep } from 'node:timers/promises';
import { DataSource, type DataSourceOptions, type Logger } from 'typeorm';

type PostgresOptions = Extract<DataSourceOptions, { type: 'postgres' }>;
type Say = (message: string) => void;

/** Postgres advisory lock key of whoever applies migrations. Each environment has its own database. */
const MIGRATION_LOCK_KEY = "hashtext('nadeshiko:migrations')";

interface LockOptions {
  say?: Say;
  waitMs?: number;
  pollMs?: number;
}

/**
 * Runs `work` while no one else applies migrations to this database: TypeORM has no lock of its own, and two runs at
 * once would both apply the same one. It asks for the lock again and again instead of waiting inside Postgres, because
 * a `CREATE INDEX CONCURRENTLY` of the holder waits for every open query, and that one would be waiting for it.
 */
export async function withMigrationLock<T>(
  db: DataSource,
  work: () => Promise<T>,
  { say = console.log, waitMs = 15 * 60_000, pollMs = 1_000 }: LockOptions = {},
): Promise<T> {
  const session = db.createQueryRunner();
  await session.connect();
  try {
    const deadline = Date.now() + waitMs;
    for (let attempt = 0; ; attempt++) {
      const [row] = await session.query(`SELECT pg_try_advisory_lock(${MIGRATION_LOCK_KEY}) AS acquired`);
      if (row.acquired) break;
      if (Date.now() >= deadline) throw new Error('Another run is still applying migrations to this database');
      if (attempt === 0) say('Another run is applying migrations to this database. Waiting for it to end.');
      await sleep(pollMs);
    }
    try {
      return await work();
    } finally {
      // A lost connection has freed it already, and must not hide why the work failed.
      await session.query(`SELECT pg_advisory_unlock(${MIGRATION_LOCK_KEY})`).catch(() => undefined);
    }
  } finally {
    await session.release();
  }
}

/** Says what TypeORM does with the migrations and how long after the line before, which is how long each one took. */
class MigrationLogger implements Logger {
  private last = Date.now();

  constructor(private readonly say: Say) {}

  private tell(message: string): void {
    const now = Date.now();
    this.say(`[+${((now - this.last) / 1000).toFixed(1)} s] ${message}`);
    this.last = now;
  }

  logQuery(): void {}
  logQuerySlow(): void {}

  logQueryError(error: string | Error, query: string): void {
    this.tell(`Failed: ${error instanceof Error ? error.message : error}\n${query}`);
  }

  logSchemaBuild(message: string): void {
    this.tell(message);
  }

  logMigration(message: string): void {
    this.tell(message);
  }

  log(_level: 'log' | 'info' | 'warn', message: unknown): void {
    this.tell(String(message));
  }
}

/**
 * Applies the pending migrations and gives back their names. Each one has its own transaction unless it opts out, as in
 * `config/database.ts`: when one fails, the ones before it stay applied and the next run begins at the one that failed.
 */
export async function applyMigrations(
  connection: Omit<PostgresOptions, 'type' | 'logger' | 'migrationsTransactionMode'>,
  options: LockOptions = {},
): Promise<string[]> {
  const db = new DataSource({
    migrations: ['./db/migrations/**/*.ts'],
    extra: { options: '-c jit=off', max: 3 },
    ...connection,
    type: 'postgres',
    migrationsTransactionMode: 'each',
    logger: new MigrationLogger(options.say ?? console.log),
  });
  await db.initialize();
  try {
    const applied = await withMigrationLock(db, () => db.runMigrations(), options);
    return applied.map(({ name }) => name);
  } finally {
    await db.destroy();
  }
}
