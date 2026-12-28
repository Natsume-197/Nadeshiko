import type { Request, Response } from 'express';
import { AppDataSource } from '@config/database';
import { InvalidRequestError } from '@app/errors';
import { assertUser } from '@app/middleware/authentication';
import { assertReader, bodyOf } from '@app/controllers/studyRequest';
import { setProductEmailCategory } from '@app/services/email/unsubscribe';
import { reminderState } from '@app/services/study/reminders';

/** How the reader's daily reminder stands (task 73). Its hour is in the study settings. */
export async function getStudyReminder(req: Request, res: Response): Promise<void> {
  res.json(await reminderState(AppDataSource, assertUser(req).id));
}

/** By email too, or not. The same switch as the one in the notification settings and in the link of the email. */
export async function patchStudyReminder(req: Request, res: Response): Promise<void> {
  const { id } = assertReader(req);
  const { email } = bodyOf(req);
  if (typeof email !== 'boolean') throw new InvalidRequestError('Invalid study reminder');
  await setProductEmailCategory(id, 'study', email);
  res.json(await reminderState(AppDataSource, id));
}
