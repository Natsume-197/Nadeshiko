import type { Request, Response } from 'express';
import {
  MAX_OWN_FILE_BYTES,
  OWN_BATCH_FILES,
  OWN_FILES,
  type SentFiles,
} from '@brigadasos/nadeshiko-shared/studyImport';
import { AppDataSource } from '@config/database';
import { AccessDeniedError, InvalidRequestError } from '@app/errors';
import { assertUser } from '@app/middleware/authentication';
import { checkFiles, splitFiles } from '@app/controllers/ankiDeckRequest';
import { assertReader } from '@app/controllers/studyRequest';
import { sweepTrashSoon } from '@app/services/anki/deck/files';
import { changeStudy } from '@app/services/study/db';
import { deleteOwn, filesHere, forgetMissing, missingFiles, saveOwnFiles } from '@app/services/study/own/files';

/** The pictures and sounds that the reader's cards had in another app (task 73). */

export async function getOwnFiles(req: Request, res: Response): Promise<void> {
  res.json(await filesHere(AppDataSource, assertUser(req).id));
}

/** Which ones have to come, for a device that has the file they come from. */
export async function listMissingFiles(req: Request, res: Response): Promise<void> {
  res.json({ files: await missingFiles(AppDataSource, assertUser(req).id) });
}

export function readSentFiles(body: unknown): { reader: unknown; files: SentFiles['files']; bytes: Buffer } {
  const { line, bytes } = splitFiles(body);
  const { reader, files: raw } = line;
  if (!Array.isArray(raw) || raw.length > OWN_BATCH_FILES) {
    throw new InvalidRequestError(`Expected up to ${OWN_BATCH_FILES} files`);
  }
  const files = raw.map((sent: unknown): SentFiles['files'][number] => {
    const [card, file, size]: unknown[] = Array.isArray(sent) ? sent : [];
    const isNumber = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0;
    if (!isNumber(card) || !isNumber(file) || !isNumber(size) || file >= OWN_FILES.length) {
      throw new InvalidRequestError('Expected the card of each file, which of its files it is and its bytes');
    }
    return [card, file, size];
  });
  checkFiles(
    files.map(([card, file, size]) => ({ name: `${card}:${file}`, size })),
    MAX_OWN_FILE_BYTES,
    bytes,
  );
  return { reader, files, bytes };
}

export async function saveStudyFiles(req: Request, res: Response): Promise<void> {
  const { id } = assertUser(req);
  const { reader, files, bytes } = readSentFiles(req.body);
  if (reader !== id) throw new AccessDeniedError('This session belongs to another account.');
  res.json(await saveOwnFiles(AppDataSource, id, files, bytes));
}

/** `missing=1` only stops waiting for the ones that never came. */
export async function deleteStudyFiles(req: Request, res: Response): Promise<void> {
  const { id } = assertReader(req);
  await changeStudy(AppDataSource, id, (db) => (req.query.missing === '1' ? forgetMissing(db, id) : deleteOwn(db, id)));
  sweepTrashSoon(AppDataSource);
  res.json(await filesHere(AppDataSource, id));
}
