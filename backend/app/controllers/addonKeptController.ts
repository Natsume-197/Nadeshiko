import type { Request, Response } from 'express';
import { MAX_DECK_CARDS } from '@brigadasos/nadeshiko-shared/ankiDeck';
import {
  type AddonKeptDone,
  type AddonKeptNotes,
  MAX_KEPT_FIELD,
  MAX_KEPT_NOTES,
  MAX_KEPT_SAMPLES,
} from '@brigadasos/nadeshiko-shared/ankiKept';
import { recordOf } from '@brigadasos/nadeshiko-shared/records';
import type { ImportedFile } from '@brigadasos/nadeshiko-shared/studyImport';
import { AppDataSource } from '@config/database';
import { InvalidRequestError } from '@app/errors';
import { assertUser } from '@app/middleware/authentication';
import { readFileName } from '@app/controllers/ankiDeckRequest';
import { readSentFiles } from '@app/controllers/studyFilesController';
import { type Body, bodyOf, readId } from '@app/controllers/studyRequest';
import { saveOwnFiles } from '@app/services/study/own/files';
import { endNotes, keptWanted, takeNotes } from '@app/services/study/own/fromAnki';

/** What the cards of a deck that left the reader's Anki had of their own there, as the add-on brings it (task 73). */

const MAX_FIELDS = 500;
const MAX_FILES = 20_000;

function listOf(value: unknown, max: number, what: string): unknown[] {
  if (!Array.isArray(value) || value.length > max) throw new InvalidRequestError(`Expected up to ${max} ${what}`);
  return value;
}
const isCard = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) > 0;

function readDeck(body: Body): number {
  const id = readId(body.deck);
  if (id === null) throw new InvalidRequestError('Expected the deck');
  return id;
}

/** The fields of a note, in the order of its type. */
const readFields = (raw: unknown): string[] =>
  listOf(raw, MAX_FIELDS, 'fields').map((text) => (typeof text === 'string' ? text.slice(0, MAX_KEPT_FIELD) : ''));

function readNotes(body: Body): AddonKeptNotes {
  const fields = readFields(body.fields);
  const { word } = body;
  if (!Number.isInteger(word) || Number(word) < 0 || Number(word) >= fields.length) {
    throw new InvalidRequestError('Expected the field that has the word');
  }
  return {
    deck: readDeck(body),
    fields,
    word: Number(word),
    samples: listOf(body.samples, MAX_KEPT_SAMPLES, 'samples').map(readFields),
    notes: listOf(body.notes, MAX_KEPT_NOTES, 'notes').map((raw) => {
      const { card, guid, fields: texts }: Body = recordOf(raw);
      if (!isCard(card)) throw new InvalidRequestError('Expected the card of each note');
      return { card, guid: typeof guid === 'string' ? guid.slice(0, 200) : '', fields: readFields(texts) };
    }),
    files: listOf(body.files, MAX_FILES, 'files').flatMap((raw): ImportedFile[] => {
      const [name, size]: unknown[] = Array.isArray(raw) ? raw : [];
      const read = readFileName(name);
      return read !== null && isCard(size) ? [[read, size]] : [];
    }),
  };
}

function readDone(body: Body): AddonKeptDone {
  const gone = listOf(body.gone, MAX_DECK_CARDS, 'cards');
  if (!gone.every(isCard)) throw new InvalidRequestError('Expected a list of cards');
  return { deck: readDeck(body), gone };
}

export async function getKept(req: Request, res: Response): Promise<void> {
  res.json(await keptWanted(AppDataSource, assertUser(req).id));
}

export async function saveKeptNotes(req: Request, res: Response): Promise<void> {
  await takeNotes(AppDataSource, assertUser(req).id, readNotes(bodyOf(req)));
  res.status(204).end();
}

export async function endKeptNotes(req: Request, res: Response): Promise<void> {
  await endNotes(AppDataSource, assertUser(req).id, readDone(bodyOf(req)));
  res.status(204).end();
}

/** The same as a browser sends, without saying whose they are: the key does. One of no bytes is not in Anki any more. */
export async function saveKeptFiles(req: Request, res: Response): Promise<void> {
  const { files, bytes } = readSentFiles(req.body);
  res.json(await saveOwnFiles(AppDataSource, assertUser(req).id, files, bytes));
}
