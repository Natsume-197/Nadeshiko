import type { Request, Response } from 'express';
import { AppDataSource } from '@config/database';
import { assertUser } from '@app/middleware/authentication';
import {
  readAnswerResults,
  readDeckCards,
  readDeckFiles,
  readListing,
  readLogPart,
  readLogPlan,
  readPlan,
  readSnapshot,
} from '@app/controllers/ankiDeckRequest';
import { bodyOf } from '@app/controllers/studyRequest';
import { claimAnswers, finishAnswers } from '@app/services/anki/deck/answers';
import { deckBeingSent } from '@app/services/anki/deck/deck';
import { saveFiles } from '@app/services/anki/deck/files';
import { saveListing } from '@app/services/anki/deck/listing';
import { planLog, saveLogPart } from '@app/services/anki/deck/log';
import { applySnapshot, blockDeck, planDeck, saveCards } from '@app/services/anki/deck/snapshot';
import { loadWordAttributionLookup } from '@app/services/search/segmentDocument/wordAttributionLookup';

/** The deck that a reader reviews here too (task 73), as the add-on brings it and takes the answers back. */

/** Which of the reader's Ankis asks. */
const linkOf = (req: Request): string => req.ankiLinkId ?? '';

export async function claimDeckAnswers(req: Request, res: Response): Promise<void> {
  const { id } = assertUser(req);
  res.json(await claimAnswers(AppDataSource, id, linkOf(req), bodyOf(req).all === true));
}

export async function finishDeckAnswers(req: Request, res: Response): Promise<void> {
  await finishAnswers(AppDataSource, assertUser(req).id, linkOf(req), readAnswerResults(bodyOf(req)));
  res.status(204).end();
}

export async function planAddonDeck(req: Request, res: Response): Promise<void> {
  res.json(await planDeck(AppDataSource, assertUser(req).id, readPlan(bodyOf(req))));
}

export async function saveDeckCards(req: Request, res: Response): Promise<void> {
  await saveCards(AppDataSource, assertUser(req).id, readDeckCards(bodyOf(req)));
  res.status(204).end();
}

export async function saveDeckFiles(req: Request, res: Response): Promise<void> {
  const { deck, files, bytes } = readDeckFiles(req.body);
  await deckBeingSent(AppDataSource, assertUser(req).id, deck);
  await saveFiles(AppDataSource, deck, files, bytes);
  res.status(204).end();
}

export async function saveDeck(req: Request, res: Response): Promise<void> {
  const { id } = assertUser(req);
  const link = linkOf(req);
  const snapshot = readSnapshot(bodyOf(req));
  if ('blocked' in snapshot) await blockDeck(AppDataSource, id, link, snapshot.deck, snapshot.blocked);
  else await applySnapshot(AppDataSource, id, link, snapshot);
  res.status(204).end();
}

export async function saveDeckListing(req: Request, res: Response): Promise<void> {
  const { id } = assertUser(req);
  await saveListing(AppDataSource, id, readListing(bodyOf(req)), await loadWordAttributionLookup());
  res.status(204).end();
}

export async function planDeckLog(req: Request, res: Response): Promise<void> {
  res.json(await planLog(AppDataSource, assertUser(req).id, readLogPlan(bodyOf(req))));
}

export async function saveDeckLog(req: Request, res: Response): Promise<void> {
  await saveLogPart(AppDataSource, assertUser(req).id, readLogPart(bodyOf(req)));
  res.status(204).end();
}
