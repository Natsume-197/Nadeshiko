import { spawn } from 'node:child_process';
import { createServer } from 'node:http';

/**
 * The `jobs` role's process (`config/deploy.<env>.yml`): works the similar-titles queue, which the web fills when a
 * title is added, reindexed, edited or deleted. It does nothing between jobs. Each job runs `npm run media:similar` in
 * a child process (`app/services/media/similarity/worker.ts`), inside this container's own memory limit.
 *
 * `/up` answers the image's Docker HEALTHCHECK, and starts before anything else loads.
 *
 *   npm run media:similar-worker
 */
const startedAt = new Date().toISOString();
let lastJob: { at: string; outcome: 'rebuilt' | 'failed' } | null = null;

const server = createServer((req, res) => {
  if (req.url === '/up') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ status: 'ok', role: 'jobs', startedAt, lastJob }));
    return;
  }
  res.writeHead(404).end();
});
server.listen(Number(process.env.PORT ?? 80));

await import('@config/boot');
const { PgBoss } = await import('pg-boss');
const { AppDataSource } = await import('@config/database');
const { logger } = await import('@config/log');
const { getAppPostgresConfig } = await import('@config/postgresConfig');
const { runSimilarityJob } = await import('@app/services/media/similarity/worker');
const { MEDIA_SIMILARITY_QUEUE } = await import('@app/workers/queueNames');
const { MEDIA_SIMILARITY_QUEUE_OPTIONS } = await import('@app/workers/mediaSimilarityQueue');
const { portableCommand } = await import('./lib/portableSpawn');

let child: ReturnType<typeof spawn> | null = null;

function rebuild(): Promise<void> {
  const command = portableCommand('npm', ['run', 'media:similar']);
  return new Promise((resolve, reject) => {
    const started = spawn(command.command, command.args, { stdio: 'inherit', shell: command.shell, env: process.env });
    child = started;
    started.on('error', reject);
    started.on('exit', (code, signal) => {
      child = null;
      if (code === 0) resolve();
      else reject(new Error(`media:similar exited with ${signal ?? code}`));
    });
  });
}

await AppDataSource.initialize();

const { host, port, user, password, database } = getAppPostgresConfig();
const boss = new PgBoss({
  connectionString: `postgresql://${user}:${password}@${host}:${port}/${database}`,
  schema: 'pgboss',
  application_name: 'nadeshiko-jobs',
  // The web process runs pg-boss maintenance and cron; this one only works its queue.
  supervise: false,
  schedule: false,
});
boss.on('error', (error: Error) => logger.error({ err: error }, 'PgBoss error'));
await boss.start();
// The web creates it too; whichever boots first in a deploy makes it.
await boss.createQueue(MEDIA_SIMILARITY_QUEUE, MEDIA_SIMILARITY_QUEUE_OPTIONS);
await boss.work(MEDIA_SIMILARITY_QUEUE, { batchSize: 1 }, async ([job]) => {
  logger.info({ jobId: job?.id, data: job?.data }, 'similar-titles rebuild starting');
  try {
    await runSimilarityJob(AppDataSource, rebuild);
    lastJob = { at: new Date().toISOString(), outcome: 'rebuilt' };
  } catch (error) {
    lastJob = { at: new Date().toISOString(), outcome: 'failed' };
    throw error;
  }
});
logger.info('similar-titles worker waiting for jobs');

async function shutdown(signal: NodeJS.Signals) {
  logger.info({ signal }, 'similar-titles worker stopping');
  child?.kill(signal);
  await boss.stop({ graceful: false }).catch(() => undefined);
  server.close();
  await AppDataSource.destroy().catch(() => undefined);
  process.exit(0);
}
process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);
