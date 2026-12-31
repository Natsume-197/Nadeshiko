import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';

const mocks = vi.hoisted(() => ({
  sendRecurringSweepJob: vi.fn(),
  boss: {
    on: vi.fn(),
    start: vi.fn(),
    stop: vi.fn(),
    createQueue: vi.fn(),
    updateQueue: vi.fn(),
    schedule: vi.fn(),
  },
  registerEsSyncWorkers: vi.fn(),
  setBossInstance: vi.fn(),
  registerQueueMetrics: vi.fn(),
}));

vi.mock('pg-boss', () => ({
  PgBoss: class {
    on = mocks.boss.on;
    start = mocks.boss.start;
    stop = mocks.boss.stop;
    createQueue = mocks.boss.createQueue;
    updateQueue = mocks.boss.updateQueue;
    schedule = mocks.boss.schedule;
  },
}));

vi.mock('@config/postgresConfig', () => ({
  getAppPostgresConfig: () => ({ host: 'localhost', port: 5432, user: 'test', password: 'test', database: 'test' }),
}));
vi.mock('@config/log', () => ({ logger: { error: vi.fn(), info: vi.fn() } }));
vi.mock('@app/workers/esSyncWorker', () => ({ registerEsSyncWorkers: mocks.registerEsSyncWorkers }));
vi.mock('@app/workers/pgBossClient', () => ({ setBossInstance: mocks.setBossInstance }));
vi.mock('@app/workers/workerInstrumentation', () => ({ registerQueueMetrics: mocks.registerQueueMetrics }));
vi.mock('@app/workers/emailWorker', () => ({ registerEmailWorkers: vi.fn() }));
vi.mock('@app/workers/emailLifecycleWorker', () => ({ registerEmailLifecycleWorker: vi.fn() }));
vi.mock('@app/workers/activityRetentionWorker', () => ({ registerActivityRetentionWorker: vi.fn() }));
vi.mock('@app/workers/affinityRetentionWorker', () => ({ registerAffinityRetentionWorker: vi.fn() }));
vi.mock('@app/workers/tokenParseWorker', () => ({ registerTokenParseWorker: vi.fn() }));
vi.mock('@app/workers/vocabularyAnkiImportWorker', () => ({ registerVocabularyAnkiImportWorker: vi.fn() }));
vi.mock('@app/workers/studyVocabularyQueue', () => ({
  registerStudyVocabularyWorker: vi.fn(),
  STUDY_VOCABULARY_QUEUE_OPTIONS: { retryLimit: 3, retryDelay: 60 },
}));
vi.mock('@app/workers/studyImportQueue', () => ({
  registerStudyImportWorker: vi.fn(),
  STUDY_IMPORT_QUEUE_OPTIONS: { retryLimit: 2, retryDelay: 15 },
}));
vi.mock('@app/workers/studyMemoryQueue', () => ({
  registerStudyMemoryWorker: vi.fn(),
  STUDY_MEMORY_CRON: '40 * * * *',
  STUDY_MEMORY_QUEUE_OPTIONS: { retryLimit: 0, retryDelay: 0 },
}));
vi.mock('@app/workers/studyReminderQueue', () => ({
  registerStudyReminderWorker: vi.fn(),
  STUDY_REMINDER_CRON: '*/15 * * * *',
  STUDY_REMINDER_QUEUE_OPTIONS: { retryLimit: 0, retryDelay: 0 },
}));
vi.mock('@app/workers/dictionaryRefreshWorker', () => ({ registerDictionaryRefreshWorker: vi.fn() }));
vi.mock('@app/workers/recurringLinesWorker', () => ({ registerRecurringLinesWorker: vi.fn() }));
vi.mock('@app/workers/patreonMembershipRefreshWorker', () => ({ registerPatreonMembershipRefreshWorker: vi.fn() }));
vi.mock('@app/workers/userDictionaryImportWorker', () => ({ registerUserDictionaryImportWorker: vi.fn() }));
vi.mock('@app/workers/wordWatchWorker', () => ({ registerWordWatchWorkers: vi.fn() }));
vi.mock('@app/workers/trackerSyncWorker', () => ({ registerTrackerSyncWorker: vi.fn() }));
vi.mock('@app/workers/notificationBroadcastWorker', () => ({ registerNotificationBroadcastWorker: vi.fn() }));
vi.mock('@app/workers/emailBroadcastWorker', () => ({ registerEmailBroadcastWorker: vi.fn() }));
vi.mock('@app/services/dictionary/custom/sqlitePool', () => ({ closeAllArtifactHandles: vi.fn() }));
vi.mock('@app/workers/recurringLinesQueue', () => ({ sendRecurringSweepJob: mocks.sendRecurringSweepJob }));

import { workersInitializer } from '@config/initializers/workers';
import { ES_SYNC_CREATE_QUEUE, ES_SYNC_DELETE_QUEUE, ES_SYNC_UPDATE_QUEUE } from '@app/workers/queueNames';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.boss.start.mockResolvedValue(undefined);
  mocks.boss.stop.mockResolvedValue(undefined);
  mocks.boss.createQueue.mockResolvedValue(undefined);
  mocks.boss.updateQueue.mockResolvedValue(undefined);
  mocks.boss.schedule.mockResolvedValue(undefined);
});

describe('workers initializer', () => {
  it('updates every queue with its options after createQueue', async () => {
    const context = { app: express(), server: null };
    await workersInitializer.initialize(context);

    const created = mocks.boss.createQueue.mock.calls;
    expect(mocks.boss.updateQueue.mock.calls).toEqual(created);
    created.forEach((_, i) => {
      expect(mocks.boss.createQueue.mock.invocationCallOrder[i]).toBeLessThan(
        mocks.boss.updateQueue.mock.invocationCallOrder[i]!,
      );
    });
    expect(created.map(([name]) => name)).toEqual(
      expect.arrayContaining([ES_SYNC_CREATE_QUEUE, ES_SYNC_UPDATE_QUEUE, ES_SYNC_DELETE_QUEUE]),
    );

    await workersInitializer.shutdown?.(context);
  });

  it('gives retry delays in seconds, not milliseconds', async () => {
    const context = { app: express(), server: null };
    await workersInitializer.initialize(context);

    for (const [name, options] of mocks.boss.createQueue.mock.calls) {
      expect(options.retryDelay, name).toBeLessThanOrEqual(300);
    }

    // Boot must not trigger a full-corpus recurring sweep (nightly cron + write-time jobs cover it).
    expect(mocks.sendRecurringSweepJob).not.toHaveBeenCalled();

    await workersInitializer.shutdown?.(context);
  });
});
