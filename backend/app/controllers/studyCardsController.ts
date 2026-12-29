import type { Request, Response } from 'express';
import { isAnkiCardKey } from '@brigadasos/nadeshiko-shared/ankiDeck';
import { CARD_FILTERS, CARD_MARKS, CARD_ORIGINS, CARD_SORTS } from '@brigadasos/nadeshiko-shared/studyApi';
import { AppDataSource } from '@config/database';
import { InvalidRequestError, NotFoundError } from '@app/errors';
import { assertUser } from '@app/middleware/authentication';
import { readBoundedInt } from '@app/controllers/readRequestInt';
import { localeOf } from '@app/controllers/studyRequest';
import { ankiCardDetail, cardDetail, type CardListing } from '@app/services/study/browse';
import { browseCards, browseKeys, comingCard } from '@app/services/study/comingWords';

/** Browsing the reader's cards (task 73): a list to search, filter and act on, and each card's history. */

/** Text to look for, without what Postgres refuses in a string, spaces that are not seen and quotes around it. */
const readText = (raw: unknown): string =>
  typeof raw === 'string'
    ? raw
        .normalize('NFKC')
        .replaceAll('\0', '')
        .replace(/\s+/g, ' ')
        .replace(/^[ "'“”‘’«»「」『』]+|[ "'“”‘’«»「」『』]+$/g, '')
        .slice(0, 100)
    : '';

function readListing(query: Request['query']): CardListing {
  const one = <T extends string, U>(names: readonly T[], raw: unknown, usual: U): T | U => {
    if (raw === undefined) return usual;
    const name = names.find((known) => known === raw);
    if (!name) throw new InvalidRequestError('Unknown filter, mark, origin or order');
    return name;
  };
  const id = (what: 'deck' | 'source'): number | null => {
    if (query[what] === undefined) return null;
    const read = readBoundedInt(query[what], { fallback: 0, min: 1, max: 2 ** 31 - 1 });
    if (read === null) throw new InvalidRequestError(`Invalid ${what}`);
    return read;
  };
  return {
    q: readText(query.q),
    kana: readText(query.kana) || null,
    deck: id('deck'),
    source: id('source'),
    filter: one(CARD_FILTERS, query.filter, 'all'),
    mark: one(CARD_MARKS, query.mark, null),
    from: one(CARD_ORIGINS, query.from, null),
    sort: one(CARD_SORTS, query.sort, 'due'),
    back: query.back === '1',
  };
}

export async function listStudyCards(req: Request, res: Response): Promise<void> {
  const user = assertUser(req);
  const page = readBoundedInt(req.query.page, { fallback: 1, min: 1, max: 100_000 });
  if (page === null) throw new InvalidRequestError('page must be a whole number');
  res.json(await browseCards(AppDataSource, user, readListing(req.query), page, localeOf(req.query.locale)));
}

/** Every card a list shows, to act on all of them. */
export async function listStudyCardKeys(req: Request, res: Response): Promise<void> {
  const user = assertUser(req);
  res.json({ keys: await browseKeys(AppDataSource, user, readListing(req.query)) });
}

export async function getStudyCard(req: Request, res: Response): Promise<void> {
  const user = assertUser(req);
  const key = String(req.query.key);
  // A word that is still to come has no card, only what it will be.
  const read = isAnkiCardKey(key) ? ankiCardDetail : req.query.next === '1' ? comingCard : cardDetail;
  const detail = await read(AppDataSource, user, key, localeOf(req.query.locale));
  if (!detail) throw new NotFoundError('Card not found');
  res.json(detail);
}
