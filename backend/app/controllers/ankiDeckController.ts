import { pipeline } from 'node:stream/promises';
import type { Request, Response } from 'express';
import { isTimeZone } from '@brigadasos/nadeshiko-shared/studyDay';
import { AppDataSource } from '@config/database';
import { InsufficientPermissionsError, InvalidRequestError, NotFoundError } from '@app/errors';
import { assertUser } from '@app/middleware/authentication';
import { readDeckAnswers, readFileName, readHeldCards } from '@app/controllers/ankiDeckRequest';
import { assertReader, bodyOf, isUuid, readId, withHome } from '@app/controllers/studyRequest';
import { endAnswering, saveAnswers, undoAnswer } from '@app/services/anki/deck/answers';
import { chooseDeck, deckState, resumeDeck } from '@app/services/anki/deck/choice';
import { type DeckFile, findFile, sweepTrashSoon } from '@app/services/anki/deck/files';
import { batchOfPass, deckOfPass, readerOfPass } from '@app/services/anki/deck/pass';
import { nextDeckCards } from '@app/services/anki/deck/session';
import { ankiDeckIn } from '@app/services/study/decks';
import { keepDeck } from '@app/services/study/import/keep';
import { findOwnFile } from '@app/services/study/own/files';
import { findLookFile } from '@app/services/study/own/looks';
import { stopWaiting } from '@app/services/study/own/fromAnki';
import { loadStudySettings } from '@app/services/study/settings';
import { startImportJob } from '@app/workers/studyImportQueue';

/** The Anki decks that a reader reviews on the site too (task 73), as its pages see them. */

/** What is done here ends in the reader's own Anki, and the pass for their files would outlive the visit of the
 * administrator who is in this account. */
function assertOwner(req: Request): ReturnType<typeof assertReader> {
  if (req.auth?.impersonatedBy) {
    throw new InsufficientPermissionsError('The Anki decks cannot be used while impersonating a user.');
  }
  return assertReader(req);
}

function readDeck(raw: unknown): number {
  const id = readId(raw);
  if (id === null) throw new InvalidRequestError('Expected the deck');
  return id;
}

export async function getAnkiDeck(req: Request, res: Response): Promise<void> {
  res.json(await deckState(AppDataSource, assertUser(req).id));
}

export async function chooseAnkiDeck(req: Request, res: Response): Promise<void> {
  const { id } = assertOwner(req);
  const { name } = bodyOf(req);
  if (typeof name !== 'string') throw new InvalidRequestError('Expected the name of a deck');
  await chooseDeck(AppDataSource, id, name);
  sweepTrashSoon(AppDataSource);
  res.json(await deckState(AppDataSource, id));
}

export async function resumeAnkiDeck(req: Request, res: Response): Promise<void> {
  const { id } = assertOwner(req);
  await resumeDeck(AppDataSource, id, readDeck(bodyOf(req).deck));
  res.json(await deckState(AppDataSource, id));
}

/** The deck stays here without its Anki. It is an import, and the page follows it as one. */
export async function keepAnkiDeck(req: Request, res: Response): Promise<void> {
  const { id } = assertOwner(req);
  const { deck, timeZone } = bodyOf(req);
  const zone = isTimeZone(timeZone) ? timeZone : null;
  const { import: kept, begun } = await keepDeck(AppDataSource, id, readDeck(deck), zone);
  if (begun) await startImportJob(Number(kept.id), 'apply');
  res.status(202).json({ import: kept });
}

/** What its cards had of their own in Anki and has not come stays there. */
export async function leaveKeptScenes(req: Request, res: Response): Promise<void> {
  const { id } = assertOwner(req);
  await stopWaiting(AppDataSource, id, readDeck(req.params.id));
  res.json(await deckState(AppDataSource, id));
}

export async function startAnkiDeckSession(req: Request, res: Response): Promise<void> {
  const { id } = assertOwner(req);
  const body = bodyOf(req);
  // One of the reader's, which may have none of their Anki.
  const only = body.deck === undefined ? null : await ankiDeckIn(AppDataSource, id, readDeck(body.deck));
  const [next, settings] = await Promise.all([
    nextDeckCards(AppDataSource, id, readHeldCards(body), only),
    loadStudySettings(AppDataSource, id),
  ]);
  res.json({ ...next, settings });
}

export async function saveAnkiDeckReviews(req: Request, res: Response): Promise<void> {
  const user = assertOwner(req);
  const body = bodyOf(req);
  const results = await saveAnswers(AppDataSource, user.id, readDeckAnswers(body));
  // With these the reader has stopped.
  if (body.done === true) await endAnswering(AppDataSource, user.id);
  res.json(await withHome(req, user, { results }));
}

export async function undoAnkiDeckReview(req: Request, res: Response): Promise<void> {
  const user = assertOwner(req);
  const { clientId } = bodyOf(req);
  if (!isUuid(clientId)) throw new InvalidRequestError('Expected a review');
  const undone = await undoAnswer(AppDataSource, user.id, clientId.toLowerCase());
  res.json(await withHome(req, user, { undone }));
}

export async function endAnkiDeckSession(req: Request, res: Response): Promise<void> {
  await endAnswering(AppDataSource, assertOwner(req).id);
  res.status(204).end();
}

/** The bytes that a `Range` asks for, or null when there are none there. Several at once are not worth it: all of them. */
function rangeOf(raw: string | undefined, size: number): { start: number; end: number } | null {
  const [, first = '', last = ''] = /^bytes=(\d*)-(\d*)$/.exec(raw ?? '') ?? [];
  if (!first && !last) return { start: 0, end: size - 1 };
  const start = first ? Number(first) : Math.max(0, size - Number(last));
  const end = first && last ? Math.min(Number(last), size - 1) : size - 1;
  return start <= end ? { start, end } : null;
}

async function fileOfPass(pass: unknown, name: string | null): Promise<DeckFile | null> {
  if (typeof pass !== 'string' || name === null) return null;
  const deck = deckOfPass(pass);
  if (deck !== null) return findFile(AppDataSource, deck, name);
  const batch = batchOfPass(pass);
  if (batch !== null) return findLookFile(AppDataSource, batch, name);
  const reader = readerOfPass(pass);
  return reader === null ? null : findOwnFile(AppDataSource, reader, name);
}

/**
 * A file of a deck, or of a card brought from another app, for the web server. It has no reader, only the pass of the page
 * that asks. The type goes on its own: here nothing is a page, whatever a reader has called one.
 */
export async function getAnkiDeckFile(req: Request, res: Response): Promise<void> {
  const { pass, name } = bodyOf(req);
  const file = await fileOfPass(pass, readFileName(name));
  if (!file) throw new NotFoundError('File not found');
  if ('url' in file) {
    res.redirect(302, file.url);
    return;
  }

  const tag = `"${file.tag}"`;
  res.set({ ETag: tag, 'X-File-Type': file.type, 'Accept-Ranges': 'bytes' });
  if (req.get('If-None-Match') === tag) {
    res.status(304).end();
    return;
  }
  const isSame = [undefined, tag].includes(req.get('If-Range'));
  const range = rangeOf(isSame ? req.get('Range') : undefined, file.size);
  if (!range) {
    res.status(416).set('Content-Range', `bytes */${file.size}`).end();
    return;
  }
  const { start, end } = range;
  const bytes = await file.read(range);
  if (end - start + 1 < file.size) res.status(206).set('Content-Range', `bytes ${start}-${end}/${file.size}`);
  res.set({
    'Content-Type': 'application/octet-stream',
    'Content-Disposition': 'attachment',
    'Content-Length': String(end - start + 1),
  });
  // Whoever asked can hang up halfway, which is not an error of ours.
  await pipeline(bytes, res).catch(() => bytes.destroy());
}
