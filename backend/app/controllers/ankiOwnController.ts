import type { Request, Response } from 'express';
import { MAX_NOTE_TEXT_BYTES } from '@brigadasos/nadeshiko-shared/ankiAddon';
import {
  type AddonOwnResult,
  MAX_OWN_NOTES,
  type OwnNote,
  type OwnNoteFile,
  type OwnNoteType,
} from '@brigadasos/nadeshiko-shared/ankiOwn';
import { isRecord, recordOf } from '@brigadasos/nadeshiko-shared/records';
import { AppDataSource } from '@config/database';
import { config } from '@config/config';
import { InsufficientPermissionsError, InvalidRequestError } from '@app/errors';
import { assertUser } from '@app/middleware/authentication';
import { readBoundedInt } from '@app/controllers/readRequestInt';
import { assertReader, bodyOf, localeOf, UNWRITABLE } from '@app/controllers/studyRequest';
import { cardsLackingNote, claimOwn, finishOwn, ownState, saveOwnNotes, setOwnDeck } from '@app/services/anki/own';
import { loadStudySettings } from '@app/services/study/settings';

/** The words studied here, in a deck of their own in the reader's Anki (task 73): for the site, and for the add-on. */

/** Characters of our whole design, which are about 15,000. */
const MAX_TYPE = 100_000;
const MAX_FIELDS = 40;
const MAX_FILES = 12;

const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const isShort = (value: unknown): value is string => typeof value === 'string' && /^[\w -]{1,60}$/.test(value);

function readType(raw: unknown): OwnNoteType {
  const { id, name, fields, front, back, css } = recordOf(raw);
  const names = listOf(fields);
  const isWhole =
    Number.isSafeInteger(id) && isShort(name) && names.length > 0 && names.length <= MAX_FIELDS && names.every(isShort);
  if (!isWhole || typeof front !== 'string' || typeof back !== 'string' || typeof css !== 'string') {
    throw new InvalidRequestError('Expected the design of the cards');
  }
  if (front.length + back.length + css.length > MAX_TYPE) throw new InvalidRequestError('The design is too large');
  return { id: Number(id), name, fields: names, front, back, css };
}

/** Its name is only a name: Anki writes it in its folder. One that is not ours stays out, and the card goes without it. */
function readFile(raw: unknown): OwnNoteFile[] {
  const { name, url } = recordOf(raw);
  if (typeof name !== 'string' || !/^[\p{L}\p{N}_-][\p{L}\p{N}._-]{0,119}$/u.test(name)) return [];
  if (url === undefined) return [{ name }];
  const isOurs = typeof url === 'string' && url.length <= 500 && url.startsWith(`${config.R2_BASE_URL}/`);
  return isOurs ? [{ name, url }] : [];
}

function readNotes(raw: unknown): OwnNote[] {
  const notes = listOf(raw);
  if (notes.length > MAX_OWN_NOTES) throw new InvalidRequestError(`Expected up to ${MAX_OWN_NOTES} notes`);
  return notes.filter(isRecord).flatMap(({ key, fields, tags, media }) => {
    const texts = Object.entries(recordOf(fields)).slice(0, MAX_FIELDS);
    if (typeof key !== 'string' || texts.length === 0) return [];
    const note = {
      key,
      fields: Object.fromEntries(
        texts.flatMap(([name, html]) =>
          isShort(name) && typeof html === 'string' ? [[name, html.replace(UNWRITABLE, '')]] : [],
        ),
      ),
      tags: listOf(tags)
        .slice(0, 10)
        .filter((tag): tag is string => isShort(tag) && !tag.includes(' ')),
      media: listOf(media).slice(0, MAX_FILES).flatMap(readFile),
    };
    if (Buffer.byteLength(JSON.stringify(note)) > 2 * MAX_NOTE_TEXT_BYTES) {
      throw new InvalidRequestError('This note is too large');
    }
    return [note];
  });
}

/** What is done here ends in the reader's own Anki. */
function assertOwner(req: Request): ReturnType<typeof assertReader> {
  if (req.auth?.impersonatedBy) {
    throw new InsufficientPermissionsError('Nothing goes into Anki while impersonating a user.');
  }
  return assertReader(req);
}

export async function getOwnDeck(req: Request, res: Response): Promise<void> {
  res.json(await ownState(AppDataSource, assertUser(req).id));
}

export async function saveOwnDeck(req: Request, res: Response): Promise<void> {
  const { id } = assertOwner(req);
  const { on, type } = bodyOf(req);
  if (typeof on !== 'boolean') throw new InvalidRequestError('Expected whether the words go into Anki');
  await setOwnDeck(AppDataSource, id, on, on ? readType(type) : null);
  res.json(await ownState(AppDataSource, id));
}

/** The cards that a browser has to make a note of, a page at a time. */
export async function listCardsLackingNote(req: Request, res: Response): Promise<void> {
  const user = assertUser(req);
  const after = readBoundedInt(req.query.after, { fallback: 0, min: 0, max: Number.MAX_SAFE_INTEGER });
  if (after === null) throw new InvalidRequestError('Invalid page');
  const [page, settings] = await Promise.all([
    cardsLackingNote(AppDataSource, user, String(after), MAX_OWN_NOTES, localeOf(req.query.locale)),
    loadStudySettings(AppDataSource, user.id),
  ]);
  // Their history goes from here.
  res.json({ next: page.next, settings, cards: page.cards.map((card) => ({ ...card, reviews: [] })) });
}

export async function saveOwnDeckNotes(req: Request, res: Response): Promise<void> {
  const { id } = assertOwner(req);
  await saveOwnNotes(AppDataSource, id, readNotes(bodyOf(req).notes));
  res.json(await ownState(AppDataSource, id));
}

const linkOf = (req: Request): string => req.ankiLinkId ?? '';

export async function claimOwnCards(req: Request, res: Response): Promise<void> {
  res.json(await claimOwn(AppDataSource, assertUser(req).id, linkOf(req)));
}

export async function finishOwnCards(req: Request, res: Response): Promise<void> {
  const results = listOf(bodyOf(req).results)
    .slice(0, 1000)
    .flatMap((raw): AddonOwnResult[] => {
      const { id, gone } = recordOf(raw);
      return typeof id === 'string' && /^\d{1,18}$/.test(id) ? [{ id, gone: gone === true }] : [];
    });
  await finishOwn(AppDataSource, assertUser(req).id, linkOf(req), results);
  res.status(204).end();
}
