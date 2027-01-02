import '@config/boot';
import { DataSource, MigrationExecutor } from 'typeorm';
import { APP_ENTITIES, APP_SUBSCRIBERS } from '@config/schema';
import { getAppPostgresConfig } from '@config/postgresConfig';
import { InstrumentedTypeOrmLogger } from '@app/middleware/dbInstrumentation';
import { getMeter } from '@config/telemetry';
import { logger } from '@config/log';

const postgres = getAppPostgresConfig();

export const AppDataSource = new DataSource({
  type: 'postgres',
  host: postgres.host,
  port: postgres.port,
  username: postgres.user,
  password: postgres.password,
  database: postgres.database,
  entities: APP_ENTITIES,
  subscribers: APP_SUBSCRIBERS,
  migrations: ['./db/migrations/**/*.ts'],
  // Run each migration in its own transaction unless it explicitly opts out.
  // PostgreSQL cannot build a CONCURRENT index inside a transaction, and the
  // Segment table is large enough that a blocking index build would stop writes
  // during a deploy. Individual migrations retain atomic rollback by default.
  migrationsTransactionMode: 'each',
  synchronize: false, // Use migrations instead!
  logging: true,
  // Enable slow-query logging so `InstrumentedTypeOrmLogger` receives durations; zero disables it.
  maxQueryExecutionTime: 1,
  logger: new InstrumentedTypeOrmLogger(),
  extra: {
    // Postgres compiles a query that looks costly, which takes about a second, and none of ours runs for that long. It was
    // most of what a reader with 20,000 cards waited for in the study pages.
    options: '-c jit=off',
    // Historical traffic growth filled this pool; `NadeshikoPostgresPoolNearCapacity` watches for saturation.
    max: 15,
    min: 5, // Keep warm pool for low traffic
    acquireTimeoutMillis: 60000, // 60s to acquire from pool (fail slow if stuck)
    idleTimeoutMillis: 300000, // 5min idle timeout (was 45s) - prevents connection churn
  },
});

interface PgPoolStats {
  totalCount: number;
  idleCount: number;
  waitingCount: number;
  options?: { max?: number };
}

function registerPoolMetrics(): void {
  const pool = (AppDataSource.driver as unknown as { master?: PgPoolStats }).master;
  if (!pool) return;

  const meter = getMeter();
  const attrs = { 'db.system.name': 'postgresql' };

  meter
    .createObservableGauge('db.client.connection.count', {
      description: 'Current number of connections in the pool',
      unit: '{connection}',
    })
    .addCallback((obs) => {
      // Report checked-out connections as `used`; `totalCount` includes idle connections and would make both fields
      // identical.
      obs.observe(pool.totalCount - pool.idleCount, {
        ...attrs,
        'db.client.connection.state': 'used',
      });
      obs.observe(pool.idleCount, { ...attrs, 'db.client.connection.state': 'idle' });
    });

  meter
    .createObservableGauge('db.client.connection.pending_requests', {
      description: 'Number of queued requests waiting for a connection',
      unit: '{request}',
    })
    .addCallback((obs) => {
      obs.observe(pool.waitingCount, attrs);
    });

  meter
    .createObservableGauge('db.client.connection.max', {
      description: 'Maximum number of connections in the pool',
      unit: '{connection}',
    })
    .addCallback((obs) => {
      obs.observe(pool.options?.max ?? 15, attrs);
    });
}

export async function initializeDatabase(): Promise<void> {
  try {
    await AppDataSource.initialize();
    registerPoolMetrics();
    logger.info('Database connection established successfully');
  } catch (error) {
    logger.error(error, 'Database connection failed');
    throw error;
  }
}

/** Stops a server whose code is ahead of its database. A deploy applies the migrations before it starts the new version
 * (`.kamal/hooks/pre-deploy`), so this only finds one that was started in another way. */
export async function requireCurrentSchema(): Promise<void> {
  const pending = await new MigrationExecutor(AppDataSource).getPendingMigrations();
  if (pending.length === 0) return;
  throw new Error(
    `The database has ${pending.length} pending migration(s), from ${pending[0]?.name}. ` +
      'Apply them before starting this version: scripts/remote-db.sh <env> migrate, or kamal deploy, which does it first.',
  );
}

export { AppDataSource as connection };
