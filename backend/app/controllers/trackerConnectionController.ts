import type { Request, Response } from 'express';
import type {
  CompleteTrackerLink,
  GetTrackerConnection,
  StartTrackerLink,
  SyncTrackerConnection,
  UnlinkTracker,
  UpdateTrackerSettings,
} from 'generated/routes/user';
import { NotFoundError } from '@app/errors';
import { assertUser } from '@app/middleware/authentication';
import { Media, TrackerProviderType, UserMediaProgress } from '@app/models';
import { toMediaListDTO } from './mappers/mediaMapper';
import {
  completeTrackerLink as complete,
  getTrackerState,
  startTrackerLink as start,
  syncTrackerForUser,
  unlinkTracker as unlink,
  updateTrackerSettings as updateSettings,
} from '@app/services/tracker/service';

export const getTrackerConnection: GetTrackerConnection = async (_params, respond, req) => {
  const user = assertUser(req);
  return respond.with200().body(await getTrackerState(user));
};

export const startTrackerLink: StartTrackerLink = async ({ body }, respond, req) => {
  const user = assertUser(req);
  return respond.with201().body(start(user.id, body.provider as TrackerProviderType));
};

export const completeTrackerLink: CompleteTrackerLink = async ({ body }, respond, req) => {
  const user = assertUser(req);
  const state = await complete(user, body.provider as TrackerProviderType, body.code, body.state);
  return respond.with200().body(state);
};

export const syncTrackerConnection: SyncTrackerConnection = async (_params, respond, req) => {
  const user = assertUser(req);
  return respond.with200().body(await syncTrackerForUser(user));
};

export const updateTrackerSettings: UpdateTrackerSettings = async ({ body }, respond, req) => {
  const user = assertUser(req);
  return respond.with200().body(await updateSettings(user, body));
};

export const unlinkTracker: UnlinkTracker = async (_params, respond, req) => {
  const user = assertUser(req);
  if (!(await unlink(user.id))) {
    throw new NotFoundError('No anime tracker is linked');
  }
  return respond.with204();
};

/** Cap on the titles returned for the reader's list, far above any real tracker list in our catalog. */
const TRACKER_MEDIA_LIMIT = 1000;

/**
 * The catalog titles on the reader's linked tracker list (any status), as media cards for `/media`'s My list.
 * Session-only, outside the public API.
 */
export async function listTrackerMedia(req: Request, res: Response): Promise<void> {
  const user = req.user;
  if (!user) {
    res.status(401).json({ code: 'UNAUTHORIZED', detail: 'Sign in required.' });
    return;
  }

  const ids = await UserMediaProgress.createQueryBuilder('p')
    .select('DISTINCT p.media_id', 'mediaId')
    .where('p.user_id = :userId', { userId: user.id })
    .andWhere('p.media_id IS NOT NULL')
    .limit(TRACKER_MEDIA_LIMIT)
    .getRawMany<{ mediaId: number }>();
  if (ids.length === 0) {
    res.json({ media: [] });
    return;
  }

  const media = await Media.createQueryBuilder('media')
    .leftJoinAndSelect('media.externalIds', 'externalIds')
    .leftJoinAndSelect('media.episodes', 'episodes')
    .where('media.id IN (:...ids)', { ids: ids.map((row) => Number(row.mediaId)) })
    .orderBy('media.id', 'DESC')
    .getMany();

  res.json({ media: toMediaListDTO(media) });
}
