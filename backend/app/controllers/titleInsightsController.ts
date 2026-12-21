import type { Request, Response } from 'express';
import { isSmartSearchFilterAllowed } from '@brigadasos/nadeshiko-shared/smartSearchAccess';
import { AppDataSource } from '@config/database';
import { Media } from '@app/models/Media';
import { AccessDeniedError, NotFoundError, ServiceOverloadedError } from '@app/errors';
import { isInternalProxyRequest } from '@lib/internalProxy';
import { smartSearchSemaphore } from '@app/services/search/segmentDocument/comprehensionFilter';
import {
  episodeMinutes,
  loadEpisodeTimeline,
  loadTitleCorpus,
  personalFigures,
  titleInsights,
} from '@app/services/media/titleInsights';
import { episodePart, REFERENCE_INSIGHTS, REFERENCE_MINUTES, servedFigures } from '@app/services/media/storedFigures';
import { requestEpisodeFiguresRefresh } from '@app/workers/episodeFiguresQueue';
import { getCachedUserVocabulary } from '@app/services/vocabulary/repository';
import { resolveUserSmartSearchAccess } from '@app/services/vocabulary/quota';

async function mediaIdOf(publicId: string): Promise<number> {
  const media = await Media.findOne({ where: { publicId }, select: { id: true } });
  if (!media) throw new NotFoundError('Media not found');
  return media.id;
}

/** The `episode` asked for: none for the whole title, a number for one episode's minutes, or 'invalid'. */
function episodeOf(req: Request): number | undefined | 'invalid' {
  const episode = req.query.episode;
  if (episode === undefined) return undefined;
  if (typeof episode !== 'string' || !/^\d{1,7}$/.test(episode)) return 'invalid';
  return Number(episode);
}

/** One reader's figures for a title, or for one episode's minutes. Only a miss of the title's shared part queries
 * Elasticsearch. */
async function figuresFor(
  mediaId: number,
  episode: number | undefined,
  known: ReadonlySet<number>,
  ignored: ReadonlySet<number>,
) {
  if (episode !== undefined) {
    return episodeMinutes(mediaId, episode, known, ignored, () =>
      withSearchSlot(() => loadEpisodeTimeline(mediaId, episode)),
    );
  }
  return titleInsights(mediaId, known, ignored, () => withSearchSlot(() => loadTitleCorpus(mediaId)));
}

/** Only a miss queries Elasticsearch, so only a miss waits for one of the slots it shares with Smart Search. */
async function withSearchSlot<T>(load: () => Promise<T>): Promise<T> {
  const slot = await smartSearchSemaphore.run(load, 2000);
  if (slot.busy) throw new ServiceOverloadedError();
  return slot.value;
}

/** The figures for the reference reader, the same for every visitor: read from what is stored (`storedFigures.ts`). */
export async function referenceInsights(req: Request, res: Response) {
  if (!isInternalProxyRequest(req)) throw new AccessDeniedError('Internal route');
  const mediaId = await mediaIdOf(String(req.params.publicId));
  const episode = episodeOf(req);
  if (episode === 'invalid') {
    res.sendStatus(400);
    return;
  }
  const options = {
    onStale: (id: number) => requestEpisodeFiguresRefresh('stale', [id]),
    run: withSearchSlot,
  };
  res.json(
    episode === undefined
      ? await servedFigures(AppDataSource, REFERENCE_INSIGHTS, mediaId, '', options)
      : await servedFigures(AppDataSource, REFERENCE_MINUTES, mediaId, episodePart(episode), options),
  );
}

export async function personalInsights(req: Request, res: Response) {
  const user = req.user;
  if (!user || !isSmartSearchFilterAllowed(await resolveUserSmartSearchAccess(user)))
    throw new AccessDeniedError('Title comprehension unavailable');
  const mediaId = await mediaIdOf(String(req.params.publicId));
  const episode = episodeOf(req);
  if (episode === 'invalid') {
    res.sendStatus(400);
    return;
  }
  const vocabulary = await getCachedUserVocabulary(AppDataSource, user.id, user.vocabularyRevision ?? 0);
  const body = await personalFigures({ userId: user.id, revision: vocabulary.revision, mediaId, episode }, () =>
    figuresFor(mediaId, episode, vocabulary.knownSet, vocabulary.ignoredSet),
  );
  res.type('application/json').send(body);
}
