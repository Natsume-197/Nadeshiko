import type { Request, Response } from 'express';
import { AppDataSource } from '@config/database';
import { NotFoundError } from '@app/errors';
import { assertUser } from '@app/middleware/authentication';
import { readImportCards, readImportStart } from '@app/controllers/studyImportRequest';
import { assertReader, bodyOf, readId } from '@app/controllers/studyRequest';
import {
  addImportCards,
  beginApply,
  beginCheck,
  cancelImport,
  findImport,
  listImports,
  startImport,
} from '@app/services/study/import/batches';
import { undoImport } from '@app/services/study/import/undo';
import { findNoteType } from '@app/services/study/own/looks';
import { sweepTrashSoon } from '@app/services/anki/deck/files';
import { startImportJob } from '@app/workers/studyImportQueue';
import { requestStudyVocabulary } from '@app/workers/studyVocabularyQueue';

/** Bringing cards with their history from other apps (task 73). */

function importOf(req: Request): { userId: number; id: number } {
  const { id: userId } = assertUser(req);
  const id = readId(req.params.id);
  if (id === null) throw new NotFoundError('Import not found');
  return { userId, id };
}

export async function startStudyImport(req: Request, res: Response): Promise<void> {
  const user = assertReader(req);
  res.status(201).json({ import: await startImport(AppDataSource, user.id, readImportStart(bodyOf(req))) });
}

export async function listStudyImports(req: Request, res: Response): Promise<void> {
  res.json({ imports: await listImports(AppDataSource, assertUser(req).id) });
}

export async function getStudyImport(req: Request, res: Response): Promise<void> {
  const { userId, id } = importOf(req);
  res.json({ import: await findImport(AppDataSource, userId, id) });
}

/** The templates of some cards, for the page that shows them. They are the same for as long as they are there. */
export async function getStudyNoteType(req: Request, res: Response): Promise<void> {
  const { id: userId } = assertUser(req);
  const id = readId(req.params.id);
  if (id === null) throw new NotFoundError('Kind of note not found');
  res.set('Cache-Control', 'private, max-age=604800, immutable').json(await findNoteType(AppDataSource, userId, id));
}

export async function addStudyImportCards(req: Request, res: Response): Promise<void> {
  const { userId, id } = importOf(req);
  const { from, cards } = readImportCards(bodyOf(req));
  res.json({ import: await addImportCards(AppDataSource, userId, id, from, cards) });
}

export async function checkStudyImport(req: Request, res: Response): Promise<void> {
  const { userId, id } = importOf(req);
  if (await beginCheck(AppDataSource, userId, id)) await startImportJob(id, 'check');
  res.status(202).json({ import: await findImport(AppDataSource, userId, id) });
}

export async function applyStudyImport(req: Request, res: Response): Promise<void> {
  const { userId, id } = importOf(req);
  const { settings, media } = bodyOf(req);
  const wanted = { settings: settings === true, media: media === true };
  if (await beginApply(AppDataSource, userId, id, wanted)) await startImportJob(id, 'apply');
  res.status(202).json({ import: await findImport(AppDataSource, userId, id) });
}

export async function undoStudyImport(req: Request, res: Response): Promise<void> {
  const { userId, id } = importOf(req);
  await undoImport(AppDataSource, userId, id);
  sweepTrashSoon(AppDataSource);
  await requestStudyVocabulary(userId);
  res.json({ import: await findImport(AppDataSource, userId, id) });
}

export async function cancelStudyImport(req: Request, res: Response): Promise<void> {
  const { userId, id } = importOf(req);
  await cancelImport(AppDataSource, userId, id);
  res.status(204).end();
}
