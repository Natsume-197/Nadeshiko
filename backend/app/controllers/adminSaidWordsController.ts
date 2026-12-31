import type { Request, Response } from 'express';
import { recordOf } from '@brigadasos/nadeshiko-shared/records';
import {
  isSaidWordVersion,
  MAX_RUN_TITLES,
  MAX_SAID_PLACES,
  type SaidWordChoice,
} from '@brigadasos/nadeshiko-shared/saidWords';
import { isPublicId, localeOf, readId } from '@app/controllers/studyRequest';
import { InvalidRequestError, NotFoundError } from '@app/errors';
import { assertUser } from '@app/middleware/authentication';
import { Media } from '@app/models';
import { modelProgress, modelTitles, runTitles, stopTitles } from '@app/services/admin/modelTitles';
import { chooseSaidWord, listSaidWords, type SaidPlace } from '@app/services/admin/saidWords';
import { AppDataSource } from '@config/database';

/** What our model changed and what it doubts in the words of each title, and what an admin chooses instead. */

async function titleOf(raw: unknown): Promise<number> {
  const media = isPublicId(raw) ? await Media.findOne({ where: { publicId: raw }, select: { id: true } }) : null;
  if (!media) throw new NotFoundError('There is no such title');
  return media.id;
}

export async function getSaidWords(req: Request, res: Response): Promise<void> {
  res.json(await listSaidWords(AppDataSource, await titleOf(req.query.media), localeOf(req.query.locale)));
}

function readPlaces(raw: unknown): SaidPlace[] {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_SAID_PLACES) {
    throw new InvalidRequestError(`Expected up to ${MAX_SAID_PLACES} places`);
  }
  return raw.map((one) => {
    const { segmentId, start } = recordOf(one);
    const id = readId(segmentId);
    if (id === null || !Number.isInteger(start) || Number(start) < 0 || Number(start) > 32_767) {
      throw new InvalidRequestError('A place is a sentence and where the word starts in it');
    }
    return { segmentId: id, start: Number(start) };
  });
}

function readChoice(raw: unknown): SaidWordChoice {
  const choice = raw === 'before' || isSaidWordVersion(raw) ? raw : readId(raw);
  if (choice === null) throw new InvalidRequestError('Expected a word, "before" or a version');
  return choice;
}

export async function setSaidWord(req: Request, res: Response): Promise<void> {
  const body = recordOf(req.body);
  const choice = readChoice(body.to);
  const places = readPlaces(body.places);
  const mediaId = await titleOf(body.media);
  await chooseSaidWord(AppDataSource, assertUser(req).id, mediaId, places, choice);
  res.json(await listSaidWords(AppDataSource, mediaId, localeOf(body.locale)));
}

export async function getModelTitles(_req: Request, res: Response): Promise<void> {
  res.json(await modelTitles(AppDataSource));
}

export async function getModelProgress(_req: Request, res: Response): Promise<void> {
  res.json(await modelProgress(AppDataSource));
}

/** Has the model read some titles, or read them again. */
export async function runModel(req: Request, res: Response): Promise<void> {
  const { media } = recordOf(req.body);
  if (!Array.isArray(media) || media.length === 0 || media.length > MAX_RUN_TITLES || !media.every(isPublicId)) {
    throw new InvalidRequestError(`Expected up to ${MAX_RUN_TITLES} titles`);
  }
  await runTitles(AppDataSource, media);
  res.json(await modelTitles(AppDataSource));
}

export async function stopModel(_req: Request, res: Response): Promise<void> {
  await stopTitles(AppDataSource);
  res.json(await modelTitles(AppDataSource));
}
