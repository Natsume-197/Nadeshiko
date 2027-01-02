import type { Request, Response } from 'express';
import { DECK_NAME_LENGTH } from '@brigadasos/nadeshiko-shared/studyApi';
import { AppDataSource } from '@config/database';
import { InvalidRequestError } from '@app/errors';
import { assertReader, bodyOf, readId, textOf } from '@app/controllers/studyRequest';
import { readSources } from '@app/controllers/studySourcesController';
import { sweepTrashSoon } from '@app/services/anki/deck/files';
import { createDeck, deleteDeck, orderDecks, restoreDeck, updateDeck } from '@app/services/study/deckChanges';
import { MAX_DECKS } from '@app/services/study/decks';
import { readDeckPatch } from '@app/services/study/settings';
import { syncStudyVocabulary } from '@app/services/study/vocabulary';
import { hasPlus } from '@app/services/vocabulary/quota';

/** The decks of a reader. */

function deckId(raw: unknown): number {
  const id = readId(raw);
  if (!id) throw new InvalidRequestError('Invalid deck');
  return id;
}

/** What a deck decides for itself, out of a body. */
function readSettings(raw: unknown): NonNullable<ReturnType<typeof readDeckPatch>> {
  const patch = readDeckPatch(raw ?? {});
  if (!patch) throw new InvalidRequestError('Invalid settings of a deck');
  return patch;
}

export async function createStudyDeck(req: Request, res: Response): Promise<void> {
  const user = assertReader(req);
  const body = bodyOf(req);
  const name = textOf(body.name, DECK_NAME_LENGTH);
  if (!name) throw new InvalidRequestError('A deck needs a name');
  const deck = { name, settings: readSettings(body.settings).own, sources: readSources(body.sources ?? []) };
  res.status(201).json({ id: await createDeck(AppDataSource, user.id, deck, await hasPlus(user)) });
}

export async function updateStudyDeck(req: Request, res: Response): Promise<void> {
  const user = assertReader(req);
  const body = bodyOf(req);
  const name = textOf(body.name, DECK_NAME_LENGTH);
  if (body.name !== undefined && !name) throw new InvalidRequestError('A deck needs a name');
  await updateDeck(AppDataSource, user.id, deckId(req.params.id), { name, ...readSettings(body.settings) });
  res.status(204).end();
}

/** The order of the decks: the ids given first, then the rest as they were. */
export async function orderStudyDecks(req: Request, res: Response): Promise<void> {
  const user = assertReader(req);
  const { ids } = bodyOf(req);
  if (!Array.isArray(ids) || ids.length > MAX_DECKS || ids.some((id) => readId(id) === null)) {
    throw new InvalidRequestError('Expected the ids of the decks');
  }
  await orderDecks(AppDataSource, user.id, ids);
  res.status(204).end();
}

/** `moveTo` is the deck for its cards; without it they stop. `forget` clears its history too; `forgetKnown` forgets words learned in it. */
export async function deleteStudyDeck(req: Request, res: Response): Promise<void> {
  const user = assertReader(req);
  const { moveTo, lose, forget, forgetKnown } = bodyOf(req);
  const gone = await deleteDeck(AppDataSource, user.id, deckId(req.params.id), {
    moveTo: moveTo == null ? null : deckId(moveTo),
    lose: lose === true,
    forget: forget === true,
    forgetKnown: forgetKnown === true,
  });
  if (gone.anki !== null) sweepTrashSoon(AppDataSource);
  await syncStudyVocabulary(AppDataSource, user.id);
  res.json(gone);
}

export async function restoreStudyDeck(req: Request, res: Response): Promise<void> {
  const user = assertReader(req);
  const { anki } = bodyOf(req);
  await restoreDeck(AppDataSource, user.id, deckId(req.params.id), typeof anki === 'string' ? anki : null);
  await syncStudyVocabulary(AppDataSource, user.id);
  res.status(204).end();
}
