import type { Request, Response } from 'express';
import { AppDataSource } from '@config/database';
import { Media } from '@app/models/Media';
import { AccessDeniedError, NotFoundError } from '@app/errors';
import { isInternalProxyRequest } from '@lib/internalProxy';
import { getSimilarMedia } from '@app/services/media/similarity/query';

export async function mediaSimilar(req: Request, res: Response) {
  if (!isInternalProxyRequest(req)) throw new AccessDeniedError('Internal route');
  const publicId = String(req.params.publicId);
  const media = await Media.findOne({ where: { publicId }, select: { id: true } });
  if (!media) throw new NotFoundError('Media not found');
  const items = await getSimilarMedia(AppDataSource, media.id, 8);
  res.json({ items });
}
