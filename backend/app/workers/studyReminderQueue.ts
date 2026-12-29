import type { PgBoss } from 'pg-boss';
import { AppDataSource } from '@config/database';
import { sendDueReminders } from '@app/services/study/reminders';
import { STUDY_REMINDER_QUEUE } from './queueNames';
import { instrumentedHandler } from './workerInstrumentation';

/** Every quarter of an hour: some time zones are 30 or 45 minutes off. */
export const STUDY_REMINDER_CRON = '*/15 * * * *';

/** pg-boss measures these in seconds. Not tried again: the next run is minutes away. */
export const STUDY_REMINDER_QUEUE_OPTIONS = {
  retryLimit: 0,
  retryDelay: 0,
  expireInSeconds: 600,
  retentionSeconds: 3600,
};

export async function registerStudyReminderWorker(boss: PgBoss): Promise<void> {
  await boss.work(
    STUDY_REMINDER_QUEUE,
    { batchSize: 1 },
    instrumentedHandler(STUDY_REMINDER_QUEUE, () => sendDueReminders(AppDataSource)),
  );
}
