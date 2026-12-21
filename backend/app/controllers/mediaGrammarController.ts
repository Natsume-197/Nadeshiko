import type { Request, Response } from 'express';
import { AppDataSource } from '@config/database';
import { Media } from '@app/models/Media';
import { AccessDeniedError, NotFoundError, ServiceOverloadedError } from '@app/errors';
import { isInternalProxyRequest } from '@lib/internalProxy';
import { GRAMMAR_FIGURES, servedFigures } from '@app/services/media/storedFigures';
import { requestEpisodeFiguresRefresh } from '@app/workers/episodeFiguresQueue';

/** A title's grammar point counts and distinct kanji, read from what is stored (`storedFigures.ts`). */
export async function mediaGrammar(req: Request, res: Response) {
  if (!isInternalProxyRequest(req)) throw new AccessDeniedError('Internal route');
  const publicId = String(req.params.publicId);
  const media = await Media.findOne({ where: { publicId }, select: { id: true } });
  if (!media) throw new NotFoundError('Media not found');
  const figures = await servedFigures(AppDataSource, GRAMMAR_FIGURES, media.id, '', {
    onStale: (mediaId) => requestEpisodeFiguresRefresh('stale', [mediaId]),
    run: (fn) => fn(),
  });
  if (!figures) throw new ServiceOverloadedError();
  res.json(figures);
}
