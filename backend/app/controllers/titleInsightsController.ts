import type { Request, Response } from 'express';
import { isSmartSearchFilterAllowed } from '@brigadasos/nadeshiko-shared/smartSearchAccess';
import { AppDataSource } from '@config/database';
import { Media } from '@app/models/Media';
import { AccessDeniedError, NotFoundError, ServiceOverloadedError } from '@app/errors';
import { isInternalProxyRequest } from '@lib/internalProxy';
import { smartSearchSemaphore } from '@app/services/search/segmentDocument/comprehensionFilter';
import { episodeMinutes, loadEpisodeTimeline, loadTitleCorpus, titleInsights } from '@app/services/media/titleInsights';
import { getCachedUserVocabulary } from '@app/services/vocabulary/repository';
import { resolveUserSmartSearchAccess } from '@app/services/vocabulary/quota';

async function sendFigures(
  req: Request,
  res: Response,
  publicId: string,
  known: ReadonlySet<number>,
  ignored: ReadonlySet<number>,
) {
  const media = await Media.findOne({ where: { publicId }, select: { id: true } });
  if (!media) throw new NotFoundError('Media not found');
  const episode = req.query.episode;
  if (episode !== undefined) {
    if (typeof episode !== 'string' || !/^\d{1,7}$/.test(episode)) {
      res.sendStatus(400);
      return;
    }
    const number = Number(episode);
    res.json(
      await episodeMinutes(media.id, number, known, ignored, () =>
        withSearchSlot(() => loadEpisodeTimeline(media.id, number)),
      ),
    );
    return;
  }
  res.json(await titleInsights(media.id, known, ignored, () => withSearchSlot(() => loadTitleCorpus(media.id))));
}

/** Only a miss queries Elasticsearch, so only a miss waits for one of the slots it shares with Smart Search. */
async function withSearchSlot<T>(load: () => Promise<T>): Promise<T> {
  const slot = await smartSearchSemaphore.run(load, 2000);
  if (slot.busy) throw new ServiceOverloadedError();
  return slot.value;
}

export async function referenceInsights(req: Request, res: Response) {
  if (!isInternalProxyRequest(req)) throw new AccessDeniedError('Internal route');
  const rows: { word_id: number }[] = await AppDataSource.query(
    'SELECT word_id FROM dict.frequency WHERE rank <= 1000',
  );
  await sendFigures(req, res, String(req.params.publicId), new Set(rows.map((row) => Number(row.word_id))), new Set());
}

export async function personalInsights(req: Request, res: Response) {
  const user = req.user;
  if (!user || !isSmartSearchFilterAllowed(await resolveUserSmartSearchAccess(user)))
    throw new AccessDeniedError('Title comprehension unavailable');
  const vocabulary = await getCachedUserVocabulary(AppDataSource, user.id, user.vocabularyRevision ?? 0);
  await sendFigures(req, res, String(req.params.publicId), vocabulary.knownSet, new Set(vocabulary.ignoredIds));
}
