import type { Request, Response } from 'express';
import { STUDY_TEXT_LIMITS } from '@brigadasos/nadeshiko-shared/study';
import { AppDataSource } from '@config/database';
import { InvalidRequestError, NotFoundError } from '@app/errors';
import { assertUser } from '@app/middleware/authentication';
import { readBoundedInt } from '@app/controllers/readRequestInt';
import { assertReader, bodyOf, readId } from '@app/controllers/studyRequest';
import { showWords } from '@app/services/study/sources';
import { addToText, startText } from '@app/services/study/texts';
import { understoodWords } from '@app/services/study/unlock';
import { getCachedUserVocabulary } from '@app/services/vocabulary/repository';

/** Texts of a reader's own to study the words of. */

function textId(req: Request): number {
  const id = readId(req.params.id);
  if (!id) throw new InvalidRequestError('Invalid text');
  return id;
}

export async function startStudyText(req: Request, res: Response): Promise<void> {
  const user = assertReader(req);
  const { name } = bodyOf(req);
  const clean = typeof name === 'string' ? name.replaceAll('\0', '').trim().slice(0, STUDY_TEXT_LIMITS.name) : '';
  if (!clean) throw new InvalidRequestError('A text needs a name');
  res.status(201).json({ id: await startText(AppDataSource, user.id, clean) });
}

export async function addToStudyText(req: Request, res: Response): Promise<void> {
  const user = assertReader(req);
  const { from: rawFrom, sentences } = bodyOf(req);
  const from = readBoundedInt(rawFrom, { fallback: -1, min: -1, max: STUDY_TEXT_LIMITS.total });
  if (
    from === null ||
    from < 0 ||
    !Array.isArray(sentences) ||
    sentences.length === 0 ||
    sentences.length > STUDY_TEXT_LIMITS.sentences ||
    sentences.some((one) => typeof one !== 'string' || one.length > STUDY_TEXT_LIMITS.sentence) ||
    sentences.reduce((sum: number, one: string) => sum + one.length, 0) > STUDY_TEXT_LIMITS.characters
  ) {
    throw new InvalidRequestError(`Expected up to ${STUDY_TEXT_LIMITS.sentences} sentences`);
  }
  res.json({ sentences: await addToText(AppDataSource, user.id, textId(req), from, sentences) });
}

/** What there is to learn in a text, before making a deck of it. */
export async function getStudyText(req: Request, res: Response): Promise<void> {
  const user = assertUser(req);
  const id = textId(req);
  const rows: unknown[] = await AppDataSource.query(`SELECT 1 FROM "StudyText" WHERE id = $1 AND user_id = $2`, [
    id,
    user.id,
  ]);
  if (rows.length === 0) throw new NotFoundError('Text not found');
  const vocabulary = await getCachedUserVocabulary(AppDataSource, user.id, user.vocabularyRevision ?? 0);
  const [{ ids }, known] = await Promise.all([
    showWords(AppDataSource, { textId: id }),
    understoodWords(AppDataSource, user.id, vocabulary),
  ]);
  res.json({ words: ids.length, left: ids.filter((word) => !known.has(word)).length });
}
