import type { Request, Response } from 'express';
import { AppDataSource } from '@config/database';
import { Media } from '@app/models/Media';
import { AccessDeniedError, NotFoundError, ServiceOverloadedError } from '@app/errors';
import { isInternalProxyRequest } from '@lib/internalProxy';
import { countTitleKanji } from '@app/services/media/countTitleKanji';
import { grammarCounts } from '@app/services/media/grammarCounts';

export async function mediaGrammar(req: Request, res: Response) {
  if (!isInternalProxyRequest(req)) throw new AccessDeniedError('Internal route');
  const publicId = String(req.params.publicId);
  const media = await Media.findOne({ where: { publicId }, select: { id: true } });
  if (!media) throw new NotFoundError('Media not found');
  const counts = await grammarCounts(media.id);
  if (!counts) throw new ServiceOverloadedError();
  // Keep text on the server. Batch by episode to bound each string and deduplicate across episodes.
  const rows = await AppDataSource.query<{ text: string }[]>(
    `SELECT string_agg(content, '') AS text FROM "Segment"
      WHERE media_id = $1 AND status = 'ACTIVE' GROUP BY episode`,
    [media.id],
  );
  res.json({ ...counts, uniqueKanji: countTitleKanji(rows) });
}
