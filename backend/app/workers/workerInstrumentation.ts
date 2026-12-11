import type { Job, PgBoss } from 'pg-boss';
import type { Attributes } from '@opentelemetry/api';
import { getTracer, getMeter } from '@config/telemetry';
import { recordError } from '@lib/errorFingerprint';
import { logger } from '@config/log';

const DURATION_BUCKETS = [0.01, 0.05, 0.1, 0.5, 1, 5, 10, 30, 60];

const meter = getMeter();

const jobDuration = meter.createHistogram('pgboss.job.duration', {
  description: 'Duration of pg-boss job processing',
  unit: 's',
  advice: { explicitBucketBoundaries: DURATION_BUCKETS },
});

const jobCount = meter.createCounter('pgboss.job.count', {
  description: 'Number of pg-boss jobs processed',
  unit: '{job}',
});

const FAILED_COUNTS_TTL_MS = 60_000;

interface QueueSizeObserver {
  observe(value: number, attributes?: Attributes): void;
}

export async function observeQueueSizes(
  boss: Pick<PgBoss, 'getQueues'>,
  queueNames: readonly string[],
  obs: QueueSizeObserver,
): Promise<void> {
  if (queueNames.length === 0) return;

  try {
    // One batch query via pg-boss's public API replaces 22 sequential `getQueue()` round-trips per metrics scrape.
    const queues = await boss.getQueues([...queueNames]);
    const requested = new Set(queueNames);

    for (const stats of queues) {
      if (!stats || !requested.has(stats.name)) continue;
      obs.observe(stats.queuedCount, { 'pgboss.queue': stats.name, 'pgboss.state': 'queued' });
      obs.observe(stats.activeCount, { 'pgboss.queue': stats.name, 'pgboss.state': 'active' });
      obs.observe(stats.deferredCount, { 'pgboss.queue': stats.name, 'pgboss.state': 'deferred' });
    }
  } catch (err) {
    logger.debug({ err }, 'Failed to get queue stats');
  }
}

export function registerQueueMetrics(boss: PgBoss, queueNames: readonly string[]): void {
  meter
    .createObservableGauge('pgboss.queue.size', {
      description: 'Number of jobs in each state per queue',
      unit: '{job}',
    })
    .addCallback((obs) => observeQueueSizes(boss, queueNames, obs));

  const db = boss.getDb();
  let cachedFailedRows: Array<{ name: string; count: number }> = [];
  let failedFetchedAt = 0;

  meter
    .createObservableGauge('pgboss.queue.failed', {
      description: 'Number of failed jobs per queue',
      unit: '{job}',
    })
    .addCallback(async (obs) => {
      try {
        const now = Date.now();
        if (now - failedFetchedAt >= FAILED_COUNTS_TTL_MS) {
          const result = await db.executeSql(
            `SELECT name, COUNT(*)::int AS count FROM pgboss.job WHERE state = 'failed' GROUP BY name`,
          );
          cachedFailedRows = result.rows as Array<{ name: string; count: number }>;
          failedFetchedAt = now;
        }
        for (const row of cachedFailedRows) {
          obs.observe(row.count, { 'pgboss.queue': row.name });
        }
      } catch (err) {
        logger.debug({ err }, 'Failed to get failed job counts');
      }
    });
}

export function instrumentedHandler<T>(
  queueName: string,
  handler: (jobs: Job<T>[]) => Promise<void>,
): (jobs: Job<T>[]) => Promise<void> {
  const tracer = getTracer();

  return async (jobs: Job<T>[]) => {
    return tracer.startActiveSpan(`pgboss.process ${queueName}`, async (span) => {
      span.setAttribute('messaging.system', 'pgboss');
      span.setAttribute('messaging.destination.name', queueName);
      span.setAttribute('messaging.batch.message_count', jobs.length);

      const startTime = performance.now();
      try {
        await handler(jobs);
        jobCount.add(jobs.length, { 'pgboss.queue': queueName, 'pgboss.status': 'completed' });
      } catch (error) {
        recordError(error instanceof Error ? error : new Error(String(error)), `worker:${queueName}`, {
          'pgboss.queue': queueName,
        });
        jobCount.add(jobs.length, { 'pgboss.queue': queueName, 'pgboss.status': 'failed' });
        throw error;
      } finally {
        const durationS = (performance.now() - startTime) / 1000;
        jobDuration.record(durationS, { 'pgboss.queue': queueName });
        span.end();
      }
    });
  };
}
