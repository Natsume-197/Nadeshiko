import type { Request, Response } from 'express';
import { AppDataSource } from '@config/database';
import { assertReader, bodyOf, localeOf, settingsFor } from '@app/controllers/studyRequest';
import { studyAhead } from '@app/services/study/ahead';
import { sessionFrame } from '@app/services/study/settings';
import { endCatchUp } from '@app/services/study/workload';

/** The cards of the next days, for a device that keeps them to review without a connection (task 73). */
export async function getStudyAhead(req: Request, res: Response): Promise<void> {
  const user = assertReader(req);
  const { timeZone, locale } = bodyOf(req);
  const settings = await endCatchUp(AppDataSource, user.id, await settingsFor(user.id, timeZone));
  const now = Date.now();
  const ahead = await studyAhead(AppDataSource, user, settings, localeOf(locale));
  res.json({ ...ahead, ...sessionFrame(settings, now) });
}
