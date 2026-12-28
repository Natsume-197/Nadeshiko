import type { Request, Response } from 'express';
import { AppDataSource } from '@config/database';
import { Media } from '@app/models/Media';
import { Segment, SegmentStatus } from '@app/models/Segment';
import { AccessDeniedError, NotFoundError, ServiceOverloadedError } from '@app/errors';
import { isInternalProxyRequest } from '@lib/internalProxy';
import { GRAMMAR_FIGURES, servedFigures } from '@app/services/media/storedFigures';
import { loadSegmentGrammarMatches } from '@app/services/search/segmentDocument/grammarLookup';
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

/** The searchable grammar points one sentence uses and where, as `grammar:tag` stored them: read when a reader opens
 * a sentence's grammar, so a page of results never carries them. */
export async function segmentGrammar(req: Request, res: Response) {
  if (!isInternalProxyRequest(req)) throw new AccessDeniedError('Internal route');
  const publicId = String(req.params.publicId);
  const segment = await Segment.findOne({ where: { publicId, status: SegmentStatus.ACTIVE }, select: { id: true } });
  if (!segment) throw new NotFoundError('Segment not found');
  const matches = await loadSegmentGrammarMatches([segment.id]);
  res.json({ matches: matches.get(segment.id) ?? [] });
}
