import { modelReport } from '@app/services/admin/modelRelease';
import type { Request, Response } from 'express';
import { recordOf } from '@brigadasos/nadeshiko-shared/records';
import { MAX_SAID_PLACES } from '@brigadasos/nadeshiko-shared/saidWords';
import { isPublicId, localeOf, readId } from '@app/controllers/studyRequest';
import { InvalidRequestError, NotFoundError } from '@app/errors';
import { Media } from '@app/models';
import { chooseSaidWord, listSaidWords, type SaidPlace } from '@app/services/admin/saidWords';
import { AppDataSource } from '@config/database';

/** What our model changed in the words of a title, and what an admin chooses instead. */

async function titleOf(raw: unknown): Promise<number> {
  const media = isPublicId(raw) ? await Media.findOne({ where: { publicId: raw }, select: { id: true } }) : null;
  if (!media) throw new NotFoundError('There is no such title');
  return media.id;
}

export async function getSaidWords(req: Request, res: Response): Promise<void> {
  const mediaId = await titleOf(req.query.media);
  const locale = localeOf(req.query.locale);
  const [changes, release] = await Promise.all([
    listSaidWords(AppDataSource, mediaId, locale),
    modelReport(AppDataSource, mediaId, locale),
  ]);
  res.json({ changes, release });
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

export async function setSaidWord(req: Request, res: Response): Promise<void> {
  const body = recordOf(req.body);
  const to = body.to === 'before' ? 'before' : readId(body.to);
  if (to === null) throw new InvalidRequestError('Expected a word, or "before"');
  const places = readPlaces(body.places);
  const mediaId = await titleOf(body.media);
  await chooseSaidWord(AppDataSource, mediaId, places, to);
  res.json({ changes: await listSaidWords(AppDataSource, mediaId, localeOf(body.locale)) });
}
