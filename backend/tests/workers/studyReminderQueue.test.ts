import { expect, it, vi } from 'vitest';
import type { PgBoss } from 'pg-boss';

const sendDueReminders = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
vi.mock('@app/services/study/reminders', () => ({ sendDueReminders }));

import { AppDataSource } from '@config/database';
import { STUDY_REMINDER_QUEUE } from '@app/workers/queueNames';
import { registerStudyReminderWorker } from '@app/workers/studyReminderQueue';

it('sends the reminders whose hour has come', async () => {
  const work = vi.fn();
  await registerStudyReminderWorker({ work } as unknown as PgBoss);
  const [queue, , handler] = work.mock.calls[0] ?? [];
  expect(queue).toBe(STUDY_REMINDER_QUEUE);

  await handler([{ id: 'job', name: STUDY_REMINDER_QUEUE, data: {} }]);
  expect(sendDueReminders).toHaveBeenCalledExactlyOnceWith(AppDataSource);
});
