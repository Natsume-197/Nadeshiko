import { STUDY_API } from '~/utils/study';
import type { ReminderState } from '@brigadasos/nadeshiko-shared/studyApi';

export type { ReminderState } from '@brigadasos/nadeshiko-shared/studyApi';

export const reminderApi = {
  state: () => $fetch<ReminderState>(`${STUDY_API}/reminder`),
  setEmail: (email: boolean, reader: number) =>
    $fetch<ReminderState>(`${STUDY_API}/reminder`, { method: 'PATCH', body: { email, reader } }),
};
