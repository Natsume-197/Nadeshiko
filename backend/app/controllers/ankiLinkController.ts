import type { Request, Response } from 'express';
import { type AnkiLinks, readLinkCode } from '@brigadasos/nadeshiko-shared/ankiAddon';
import { AppDataSource } from '@config/database';
import { InsufficientPermissionsError, InvalidRequestError, NotFoundError } from '@app/errors';
import { assertUser } from '@app/middleware/authentication';
import { readCardsQuery, readNote, readWords } from '@app/controllers/ankiRequest';
import { assertReader, bodyOf, isUuid } from '@app/controllers/studyRequest';
import { saveWords } from '@app/services/anki/decks';
import { askHistory, forgetHistory } from '@app/services/anki/history';
import { isOnHold } from '@app/services/anki/hold';
import { answerCode, findCode } from '@app/services/anki/linkCodes';
import { listLinks, removeLink } from '@app/services/anki/links';
import { notesNotThere, removeNote, sendNote } from '@app/services/anki/outbox';

/** The reader's linked Ankis (task 73), as the site sees them. The add-on has its own routes. */

/** The Anki that a code belongs to, for the reader to see before saying yes. */
export async function getAnkiCode(req: Request, res: Response): Promise<void> {
  const code = readLinkCode(req.query.code);
  const found = code && (await findCode(AppDataSource, code));
  if (!found) throw new NotFoundError('This code does not exist or has expired');
  res.json(found);
}

export async function answerAnkiCode(req: Request, res: Response): Promise<void> {
  const { id } = assertReader(req);
  // The key would outlive the visit of the administrator who is in this account.
  if (req.auth?.impersonatedBy) {
    throw new InsufficientPermissionsError('Anki cannot be linked while impersonating a user.');
  }
  const { code: raw, approve } = bodyOf(req);
  if (typeof approve !== 'boolean') throw new InvalidRequestError('Expected a code and an answer');
  const code = readLinkCode(raw);
  if (!code || !(await answerCode(AppDataSource, id, code, approve))) {
    throw new NotFoundError('This code does not exist or has expired');
  }
  res.status(204).end();
}

export async function getAnkiLinks(req: Request, res: Response): Promise<void> {
  const { id } = assertUser(req);
  const [links, notes, onHold] = await Promise.all([
    listLinks(AppDataSource, id),
    notesNotThere(AppDataSource, id),
    isOnHold(AppDataSource),
  ]);
  res.json({ links, notes, onHold } satisfies AnkiLinks);
}

export async function deleteAnkiLink(req: Request, res: Response): Promise<void> {
  const { id: userId } = assertUser(req);
  const { id } = req.params;
  if (!isUuid(id)) throw new NotFoundError('Anki not found');
  await forgetHistory(AppDataSource, userId, id);
  if (!(await removeLink(AppDataSource, userId, id))) throw new NotFoundError('Anki not found');
  res.status(204).end();
}

/** Which cards the reader's vocabulary comes from. The site says it with every import of its own; the add-on asks. */
export async function saveAnkiWords(req: Request, res: Response): Promise<void> {
  const { id } = assertReader(req);
  await saveWords(AppDataSource, id, readWords(bodyOf(req)));
  res.status(204).end();
}

export async function askAnkiHistory(req: Request, res: Response): Promise<void> {
  const { id } = assertReader(req);
  await askHistory(AppDataSource, id, readCardsQuery(bodyOf(req)));
  res.status(204).end();
}

export async function forgetAnkiHistory(req: Request, res: Response): Promise<void> {
  await forgetHistory(AppDataSource, assertUser(req).id);
  res.status(204).end();
}

export async function sendAnkiNote(req: Request, res: Response): Promise<void> {
  const { id: userId } = assertReader(req);
  const { id, note } = bodyOf(req);
  if (!isUuid(id)) throw new InvalidRequestError('Expected a note with its id');
  const read = readNote(note);
  if ((await listLinks(AppDataSource, userId)).length === 0) throw new NotFoundError('No Anki is linked');
  await sendNote(AppDataSource, userId, id, read);
  res.status(204).end();
}

export async function deleteAnkiNote(req: Request, res: Response): Promise<void> {
  const { id: userId } = assertUser(req);
  const { id } = req.params;
  if (!isUuid(id) || !(await removeNote(AppDataSource, userId, id))) {
    throw new NotFoundError('This note is no longer waiting');
  }
  res.status(204).end();
}
