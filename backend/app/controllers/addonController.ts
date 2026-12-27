import type { Request, Response } from 'express';
import type { AddonState } from '@brigadasos/nadeshiko-shared/ankiAddon';
import { AppDataSource } from '@config/database';
import { AccessDeniedError, InvalidRequestError, NotFoundError } from '@app/errors';
import { assertUser } from '@app/middleware/authentication';
import {
  readAbout,
  readAnkiCards,
  readHistoryStart,
  readNames,
  readResults,
  readWantedScenes,
} from '@app/controllers/ankiRequest';
import { handleCardRescueQuota } from '@app/controllers/cardHealthController';
import { bodyOf, isPublicId, readId, textOf } from '@app/controllers/studyRequest';
import { importAnkiChunk } from '@app/controllers/vocabularyController';
import { loadWords } from '@app/services/anki/decks';
import { addHistoryCards, endHistory, forgetHistory, startHistory } from '@app/services/anki/history';
import { isOnHold } from '@app/services/anki/hold';
import { collectKey, createCode } from '@app/services/anki/linkCodes';
import { markWords, removeLink, saveNames } from '@app/services/anki/links';
import { claimNotes, finishNotes } from '@app/services/anki/outbox';
import { addonProgress, addonTitles, isProgressFrom } from '@app/services/anki/progress';
import { addAnkiReviews } from '@app/services/anki/reviews';
import { otherScenes } from '@app/services/anki/scenes';
import { addonState, optionsOf } from '@app/services/anki/state';
import { MAX_PROGRESS_TITLES } from '@app/services/media/titleProgress';
import { loadWordAttributionLookup } from '@app/services/search/segmentDocument/wordAttributionLookup';
import type { User } from '@app/models/User';
import { requestStudyVocabulary } from '@app/workers/studyVocabularyQueue';

/** What the Anki add-on asks for (task 73), with the key of the Anki it works in. */

const linkOf = (req: Request) => ({ user: assertUser(req), link: req.ankiLinkId ?? '' });

export async function startAnkiLink(req: Request, res: Response): Promise<void> {
  res.status(201).json(await createCode(AppDataSource, readAbout(bodyOf(req).about)));
}

/** Whether the reader has answered, and the key once they have said yes. */
export async function claimAnkiLink(req: Request, res: Response): Promise<void> {
  const { device } = bodyOf(req);
  if (typeof device !== 'string') throw new InvalidRequestError('Expected a device');
  const collected = await collectKey(AppDataSource, device);
  const status = 'key' in collected ? 200 : collected.status === 'waiting' ? 202 : 410;
  res.status(status).json(collected);
}

export async function endAnkiLink(req: Request, res: Response): Promise<void> {
  const { user, link } = linkOf(req);
  await forgetHistory(AppDataSource, user.id, link);
  await removeLink(AppDataSource, user.id, link);
  res.status(204).end();
}

export async function getAddonState(req: Request, res: Response): Promise<void> {
  const { user, link } = linkOf(req);
  res.json(await addonState(AppDataSource, user, link));
}

/** `?from=pinned&titles=a,b`, or without them for who has not chosen. */
export async function getAddonProgress(req: Request, res: Response): Promise<void> {
  const { from, titles } = req.query;
  if (from !== undefined && !isProgressFrom(from)) throw new InvalidRequestError('Expected where the titles come from');
  const pins = typeof titles === 'string' ? titles.split(',').filter(isPublicId).slice(0, MAX_PROGRESS_TITLES) : [];
  res.json(await addonProgress(AppDataSource, linkOf(req).user, { from: from ?? null, pins }));
}

export async function getAddonTitles(req: Request, res: Response): Promise<void> {
  res.json(await addonTitles(AppDataSource, linkOf(req).user, textOf(req.query.q, 100) ?? ''));
}

export async function saveAnkiCollection(req: Request, res: Response): Promise<void> {
  const body = bodyOf(req);
  await saveNames(AppDataSource, linkOf(req).link, readNames(body), readAbout(body.about));
  res.status(204).end();
}

export async function claimAnkiNotes(req: Request, res: Response): Promise<void> {
  const { user, link } = linkOf(req);
  res.json({ notes: await claimNotes(AppDataSource, user.id, link) });
}

export async function finishAnkiNotes(req: Request, res: Response): Promise<void> {
  const { user, link } = linkOf(req);
  await finishNotes(AppDataSource, user.id, link, readResults(bodyOf(req)));
  res.status(204).end();
}

export async function startAnkiHistory(req: Request, res: Response): Promise<void> {
  const { user, link } = linkOf(req);
  res.status(201).json({ import: await startHistory(AppDataSource, user.id, link, readHistoryStart(bodyOf(req))) });
}

function importOf(req: Request): number {
  const id = readId(req.params.id);
  if (id === null) throw new NotFoundError('Import not found');
  return id;
}

export async function addAnkiHistoryCards(req: Request, res: Response): Promise<void> {
  const { user, link } = linkOf(req);
  const { from, cards } = readAnkiCards(bodyOf(req));
  await addHistoryCards(AppDataSource, user.id, link, importOf(req), from, cards);
  res.status(204).end();
}

export async function endAnkiHistory(req: Request, res: Response): Promise<void> {
  const { user, link } = linkOf(req);
  await endHistory(AppDataSource, user.id, link, importOf(req));
  res.status(202).end();
}

/** The reader can turn off what the add-on brings while it is at it. */
function assertWanted(user: User, option: keyof AddonState['options']): void {
  if (!optionsOf(user.preferences)[option]) throw new AccessDeniedError('The reader does not want this from Anki');
}

/** The same as when the site reads them through AnkiConnect, but with the settings of the reader, not of the sender. */
export async function importAnkiWords(req: Request, res: Response): Promise<void> {
  const { user, link } = linkOf(req);
  assertWanted(user, 'words');
  const words = await loadWords(AppDataSource, user.id);
  if (!words) throw new InvalidRequestError('The reader has not said which decks have their words');
  req.body = { ...bodyOf(req), config: words };
  await importAnkiChunk(req, res);
  if (res.statusCode < 400) await markWords(AppDataSource, link);
}

export async function saveAnkiReviews(req: Request, res: Response): Promise<void> {
  const { user } = linkOf(req);
  assertWanted(user, 'reviews');
  const { cards } = readAnkiCards(bodyOf(req));
  const lookup = await loadWordAttributionLookup();
  const { vocabularyChanged, ...added } = await addAnkiReviews(AppDataSource, user.id, cards, lookup);
  if (vocabularyChanged) await requestStudyVocabulary(user.id);
  res.json(added);
}

export async function getAnkiScenes(req: Request, res: Response): Promise<void> {
  const { user } = linkOf(req);
  const wanted = readWantedScenes(bodyOf(req));
  res.json(await otherScenes(AppDataSource, user, wanted, await loadWordAttributionLookup()));
}

/** Counts a change of scene, like those made on the site. This one is for a window that was open already when what goes into
 * Anki was stopped: nothing is changed there without a place reserved here. */
export async function countAnkiSwap(req: Request, res: Response): Promise<void> {
  if (bodyOf(req).action === 'reserve' && (await isOnHold(AppDataSource))) {
    throw new AccessDeniedError('Nothing goes into Anki for now');
  }
  await handleCardRescueQuota(req, res);
}
