import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import type { EpisodeFiguresJobData } from '@app/workers/episodeFiguresQueue';
import type { MediaNamesJobData } from '@app/workers/mediaNamesQueue';

/**
 * The `jobs` role's process (`config/deploy.<env>.yml`). It does nothing between jobs. It works four queues:
 *
 * - similar titles, which the web fills when a title is added, reindexed, edited or deleted. Each job runs
 *   `npm run media:similar` in a child process (`app/services/media/similarity/worker.ts`), inside this container's
 *   own memory limit;
 * - a title's stored figures (`app/services/media/episodeFigures.ts` and `storedFigures.ts`), which the web fills
 *   when a title's sentences are indexed or a stored row is out of date, plus a nightly pass over every title that
 *   also rebuilds every kanji page's sentences (`app/services/dictionary/kanjiSentences.ts`). Each job is
 *   Elasticsearch queries, run in this process;
 * - a title's names (`app/services/mediaNames/refresh.ts`), which the web fills when its sentences are parsed, plus a
 *   nightly pass over the titles that changed. The sentences they correct go back to the web's search queue;
 * - the study weights of the readers with enough new answers (`app/services/study/memoryFit.ts`), once an hour and
 *   when one of them asks for it. When there is anybody, one child process looks at them all: it trains with native code.
 *
 * It also reads the titles that an admin asks for with our word model, which runs outside (`app/services/admin/modelReader.ts`).
 *
 * `/up` answers the image's Docker HEALTHCHECK, and starts before anything else loads.
 *
 *   npm run media:similar-worker
 */
const startedAt = new Date().toISOString();
let lastJob: { at: string; outcome: 'rebuilt' | 'failed' } | null = null;
let lastFiguresJob: { at: string; outcome: 'refreshed' | 'failed' } | null = null;
let lastNamesJob: { at: string; outcome: 'refreshed' | 'failed' } | null = null;
let lastFitJob: { at: string; outcome: 'fitted' | 'failed' } | null = null;

const server = createServer((req, res) => {
  if (req.url === '/up') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(
      JSON.stringify({ status: 'ok', role: 'jobs', startedAt, lastJob, lastFiguresJob, lastNamesJob, lastFitJob }),
    );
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
const { refreshAllEpisodeFigures, refreshEpisodeFigures } = await import('@app/services/media/episodeFigures');
const { refreshAllStoredFigures, refreshStoredFigures } = await import('@app/services/media/storedFigures');
const { refreshAllKanjiSentences } = await import('@app/services/dictionary/kanjiSentences');
const { MEDIA_EPISODE_FIGURES_QUEUE } = await import('@app/workers/queueNames');
const { EPISODE_FIGURES_QUEUE_OPTIONS } = await import('@app/workers/episodeFiguresQueue');
const { pendingMediaNames, refreshAllMediaNames } = await import('@app/services/mediaNames/refresh');
const { MEDIA_NAMES_QUEUE } = await import('@app/workers/queueNames');
const { MEDIA_NAMES_QUEUE_OPTIONS } = await import('@app/workers/mediaNamesQueue');
const { sendBulkEsSyncJobs } = await import('@app/workers/esSyncQueue');
const { setBossInstance } = await import('@app/workers/pgBossClient');
const { STUDY_MEMORY_QUEUE } = await import('@app/workers/queueNames');
const { runStudyFit, STUDY_MEMORY_QUEUE_OPTIONS } = await import('@app/workers/studyMemoryQueue');
const { readTitles } = await import('@app/services/admin/modelReader');
const { countChanges } = await import('@app/services/admin/modelTitles');
const { resetWordAttributionLookup } = await import('@app/services/search/segmentDocument/wordAttributionLookup');

const stopping = new AbortController();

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
setBossInstance(boss);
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
await boss.createQueue(MEDIA_EPISODE_FIGURES_QUEUE, EPISODE_FIGURES_QUEUE_OPTIONS);
await boss.work<EpisodeFiguresJobData>(MEDIA_EPISODE_FIGURES_QUEUE, { batchSize: 1 }, async ([job]) => {
  const data = job?.data;
  if (!data) return;
  try {
    if (data.all) {
      const episodes = await refreshAllEpisodeFigures(AppDataSource);
      const stored = await refreshAllStoredFigures(AppDataSource);
      const kanji = await refreshAllKanjiSentences(AppDataSource);
      logger.info(
        { jobId: job?.id, reason: data.reason, episodes, stored, kanji },
        'title figures and kanji page sentences refreshed',
      );
    } else if (data.mediaId !== undefined) {
      await refreshEpisodeFigures(AppDataSource, data.mediaId);
      // One of its sentences may be hidden now, and what the model changed in it does not count.
      await countChanges(AppDataSource, data.mediaId);
      const { failed } = await refreshStoredFigures(AppDataSource, data.mediaId);
      if (failed > 0) throw new Error(`${failed} stored figure(s) of title ${data.mediaId} could not be refreshed`);
      logger.info({ jobId: job?.id, reason: data.reason, mediaId: data.mediaId }, 'title figures refreshed');
    }
    lastFiguresJob = { at: new Date().toISOString(), outcome: 'refreshed' };
  } catch (error) {
    lastFiguresJob = { at: new Date().toISOString(), outcome: 'failed' };
    throw error;
  }
});
await boss.createQueue(MEDIA_NAMES_QUEUE, MEDIA_NAMES_QUEUE_OPTIONS);
await boss.work<MediaNamesJobData>(MEDIA_NAMES_QUEUE, { batchSize: 1 }, async ([job]) => {
  try {
    const titles = job?.data.mediaId ? [job.data.mediaId] : await pendingMediaNames(AppDataSource, { changed: true });
    const result = await refreshAllMediaNames(AppDataSource, titles, {
      onChanged: async (ids) => {
        const queued = await sendBulkEsSyncJobs(ids.map((segmentId) => ({ segmentId, operation: 'UPDATE' as const })));
        if (!queued) throw new Error(`Could not enqueue the search update for ${ids.length} sentence(s)`);
      },
    });
    if (result.failed > 0) throw new Error(`the names of ${result.failed} title(s) could not be refreshed`);
    logger.info({ jobId: job?.id, ...result }, 'title names refreshed');
    lastNamesJob = { at: new Date().toISOString(), outcome: 'refreshed' };
  } catch (error) {
    lastNamesJob = { at: new Date().toISOString(), outcome: 'failed' };
    throw error;
  }
});
await boss.createQueue(STUDY_MEMORY_QUEUE, STUDY_MEMORY_QUEUE_OPTIONS);
await boss.work(STUDY_MEMORY_QUEUE, { batchSize: 1 }, async () => {
  try {
    if (await runStudyFit(stopping.signal)) lastFitJob = { at: new Date().toISOString(), outcome: 'fitted' };
  } catch (error) {
    lastFitJob = { at: new Date().toISOString(), outcome: 'failed' };
    logger.error({ err: error }, 'study weights could not be fitted');
    throw error;
  }
});
const reading = readTitles(AppDataSource, {
  signal: stopping.signal,
  isBusy: () => child !== null,
  onRest: resetWordAttributionLookup,
});
logger.info('jobs worker waiting for similar-titles, title figures, title names and study weights jobs');

async function shutdown(signal: NodeJS.Signals) {
  logger.info({ signal }, 'similar-titles worker stopping');
  child?.kill(signal);
  stopping.abort();
  await boss.stop({ graceful: false }).catch(() => undefined);
  await reading;
  server.close();
  await AppDataSource.destroy().catch(() => undefined);
  process.exit(0);
}
process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);
