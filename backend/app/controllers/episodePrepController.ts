import type { GetEpisodeStats, GetEpisodeWords } from 'generated/routes/media';
import { AppDataSource } from '@config/database';
import { AccessDeniedError, NotFoundError, ServiceOverloadedError } from '@app/errors';
import { Media } from '@app/models/Media';
import { episodeWords } from '@app/services/media/episodePrep';
import { readEpisodeFigures, refreshEpisodeFigures } from '@app/services/media/episodeFigures';
import { requestEpisodeFiguresRefresh } from '@app/workers/episodeFiguresQueue';
import { smartSearchSemaphore } from '@app/services/search/segmentDocument/comprehensionFilter';
import { isInternalProxyRequest } from '@lib/internalProxy';

/** Preparing an episode before watching it (task 72). Server-only: the frontend server calls these and caches the
 * answers, which are the same for every reader. */

const SERVER_ONLY = 'This route is only callable by the Nadeshiko frontend server';
/** They share Smart Search's slots, being as heavy; a cache miss can wait a little longer than a search. */
const SLOT_WAIT_MS = 2_000;

async function mediaIdOf(publicId: string): Promise<number> {
  const media = await Media.findOne({ where: { publicId }, select: { id: true } });
  if (!media) throw new NotFoundError(`No media ${publicId}`);
  return media.id;
}

async function inSlot<T>(fn: () => Promise<T>): Promise<T> {
  const slot = await smartSearchSemaphore.run(fn, SLOT_WAIT_MS);
  if (slot.busy) throw new ServiceOverloadedError();
  return slot.value;
}

/** Figures for every episode of a title, for the title page. Read from what is stored; out-of-date figures are still
 * served while the `jobs` role rebuilds them, and a title with none is built once here and stored. */
export const getEpisodeStats: GetEpisodeStats = async ({ params }, respond, req) => {
  if (!isInternalProxyRequest(req)) throw new AccessDeniedError(SERVER_ONLY);
  const mediaId = await mediaIdOf(params.mediaPublicId);
  const stored = await readEpisodeFigures(AppDataSource, mediaId);
  if (stored) {
    if (!stored.current) await requestEpisodeFiguresRefresh('stale', [mediaId]);
    return respond.with200().body({ episodes: stored.episodes });
  }
  const episodes = await inSlot(() => refreshEpisodeFigures(AppDataSource, mediaId));
  return respond.with200().body({ episodes });
};

/** One episode's words with where they are said, for its preparation panel. */
export const getEpisodeWords: GetEpisodeWords = async ({ params, query }, respond, req) => {
  if (!isInternalProxyRequest(req)) throw new AccessDeniedError(SERVER_ONLY);
  const mediaId = await mediaIdOf(params.mediaPublicId);
  const words = await inSlot(() => episodeWords(AppDataSource, mediaId, params.episodeNumber, query.locale ?? 'en'));
  if (!words) throw new NotFoundError(`No episode ${params.episodeNumber} of ${params.mediaPublicId}`);
  return respond.with200().body(words);
};
