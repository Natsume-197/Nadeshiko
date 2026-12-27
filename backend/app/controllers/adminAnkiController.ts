import type { Request, Response } from 'express';
import { AppDataSource } from '@config/database';
import { ADMIN_OVERVIEW_CACHE } from '@app/controllers/adminDashboardController';
import { bodyOf } from '@app/controllers/studyRequest';
import { InvalidRequestError } from '@app/errors';
import { assertUser } from '@app/middleware/authentication';
import { loadHold, setHold } from '@app/services/admin/ankiHold';
import { Cache } from '@lib/cache';

/** The switch for what goes into the Ankis of the readers (task 73). */

export async function getAdminAnki(_req: Request, res: Response): Promise<void> {
  res.json(await loadHold(AppDataSource));
}

export async function setAdminAnki(req: Request, res: Response): Promise<void> {
  const { onHold } = bodyOf(req);
  if (typeof onHold !== 'boolean') throw new InvalidRequestError('Expected whether to stop what goes into Anki');
  await setHold(AppDataSource, assertUser(req).id, onHold);
  Cache.invalidate(ADMIN_OVERVIEW_CACHE);
  res.json(await loadHold(AppDataSource));
}
