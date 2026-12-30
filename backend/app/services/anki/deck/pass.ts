import { createHmac, hkdfSync } from 'node:crypto';
import { config } from '@config/config';
import { secretEquals } from '@lib/secretBox';
import { DAY_MS } from '@brigadasos/nadeshiko-shared/studyDay';

/**
 * What lets a browser ask for the files of one deck, or for the ones a reader's cards brought from another app: by the place
 * they have here, or by the names that the notes of an import give them. The page that shows the cards has no account on
 * the card host, so the pass goes in the address, where a relative name of a card finds it. It opens nothing else, and
 * lasts a week.
 */

const LIFE_DAYS = 7;
const PASS = /^(own\.|look\.)?([1-9a-z][0-9a-z]{0,6})\.([1-9a-z][0-9a-z]{0,5})\.([\w-]{22})$/;
/** Before the number of a reader, or of an import, and nothing before the number of a deck. */
type Prefix = 'own.' | 'look.' | '';

const key = Buffer.from(hkdfSync('sha256', config.BETTER_AUTH_SECRET, '', 'anki-deck-files', 32));

const signatureOf = (prefix: Prefix, id: number, day: number): string =>
  createHmac('sha256', key).update(`${prefix}${id}.${day}`).digest().subarray(0, 16).toString('base64url');

/** The same all day, so that the browser keeps the files it has already brought. */
function passOf(prefix: Prefix, id: number, now: number): string {
  const day = Math.floor(now / DAY_MS);
  return `${prefix}${id.toString(36)}.${day.toString(36)}.${signatureOf(prefix, id, day)}`;
}

/** What a pass of this kind opens, or null. */
function openedBy(prefix: Prefix, pass: string, now: number): number | null {
  const [, kind = '', opened = '', from = '', signature = ''] = PASS.exec(pass) ?? [];
  const [id, day] = [Number.parseInt(opened, 36), Number.parseInt(from, 36)];
  const age = Math.floor(now / DAY_MS) - day;
  const isGood = kind === prefix && age >= 0 && age <= LIFE_DAYS;
  return isGood && secretEquals(signature, signatureOf(prefix, id, day)) ? id : null;
}

export const passFor = (deckId: number, now = Date.now()): string => passOf('', deckId, now);
/** The deck that a pass opens, or null. */
export const deckOfPass = (pass: string, now = Date.now()): number | null => openedBy('', pass, now);

export const ownPassFor = (userId: number, now = Date.now()): string => passOf('own.', userId, now);
/** The reader whose own files a pass opens, or null. */
export const readerOfPass = (pass: string, now = Date.now()): number | null => openedBy('own.', pass, now);

export const lookPassFor = (batchId: number, now = Date.now()): string => passOf('look.', batchId, now);
/** The import whose files a pass opens, or null. */
export const batchOfPass = (pass: string, now = Date.now()): number | null => openedBy('look.', pass, now);
