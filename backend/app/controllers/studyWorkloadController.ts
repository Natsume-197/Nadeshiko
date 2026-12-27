import type { Request, Response } from 'express';
import { AppDataSource } from '@config/database';
import { InvalidRequestError, NotFoundError } from '@app/errors';
import { assertUser } from '@app/middleware/authentication';
import { assertReader, bodyOf, readId, settingsFor } from '@app/controllers/studyRequest';
import { moveDates, previewMovedDates, undoMovedDates } from '@app/services/study/reschedule';
import { loadStudySettings, readSettingsPatch } from '@app/services/study/settings';
import { planCatchUp } from '@app/services/study/workload';

/** Keeping the daily amount bearable (task 73): coming back after a break, and moving dates to new settings. */

export async function getStudyCatchUp(req: Request, res: Response): Promise<void> {
  const user = assertUser(req);
  const settings = await settingsFor(user.id, req.query.timeZone);
  res.json(await planCatchUp(AppDataSource, user.id, settings));
}

/** What moving the dates would do, under the settings saved or with a change to them that is not saved yet. */
export async function previewStudyDates(req: Request, res: Response): Promise<void> {
  const user = assertReader(req);
  const patch = readSettingsPatch(bodyOf(req).settings ?? {});
  if (!patch) throw new InvalidRequestError('Invalid study settings');
  const saved = await loadStudySettings(AppDataSource, user.id);
  const settings = { ...saved, ...patch, options: { ...saved.options, ...patch.options } };
  res.json(await previewMovedDates(AppDataSource, user.id, settings));
}

export async function moveStudyDates(req: Request, res: Response): Promise<void> {
  res.json(await moveDates(AppDataSource, assertReader(req).id));
}

export async function undoStudyDates(req: Request, res: Response): Promise<void> {
  const user = assertReader(req);
  const id = readId(req.params.id);
  const undone = id ? await undoMovedDates(AppDataSource, user.id, String(id)) : null;
  if (!undone) throw new NotFoundError('Nothing to take back');
  res.json(undone);
}
