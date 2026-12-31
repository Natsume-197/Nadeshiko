import type { Request, Response } from 'express';
import { STATS_RANGES, type StatsRange } from '@brigadasos/nadeshiko-shared/studyApi';
import { AppDataSource } from '@config/database';
import { InvalidRequestError } from '@app/errors';
import { assertUser } from '@app/middleware/authentication';
import { readBoundedInt } from '@app/controllers/readRequestInt';
import { assertReader, bodyOf, isUuid, localeOf, readId, settingsFor, textOf } from '@app/controllers/studyRequest';
import { answerPage, isLoggedId } from '@app/services/study/answers';
import { cardStats } from '@app/services/study/cardStats';
import { type OnlyDeck, onlyDeck } from '@app/services/study/decks';
import { forgetHistory, rememberHistory } from '@app/services/study/forget';
import { studyCalendar, studyHistory, studyStats, wordsKnown } from '@app/services/study/stats';

/** Of what is looked for in the history. */
const MAX_SEARCH = 100;

/** What the reader's answers add up to (task 73), in all their decks or in the one that they ask for. */

function readRange(raw: unknown): StatsRange {
  const range = raw === undefined ? STATS_RANGES[0] : STATS_RANGES.find((days) => String(days) === raw);
  if (!range) throw new InvalidRequestError(`days must be one of ${STATS_RANGES.join(', ')}`);
  return range;
}

async function readDeck(userId: number, raw: unknown): Promise<OnlyDeck | null> {
  const id = raw === undefined ? null : readId(raw);
  if (raw !== undefined && id === null) throw new InvalidRequestError('deck must be the number of a deck');
  return onlyDeck(AppDataSource, userId, id);
}

/** Clears the history. `at` is what brings it back. */
export async function forgetStudyHistory(req: Request, res: Response): Promise<void> {
  res.json(await forgetHistory(AppDataSource, assertReader(req).id));
}

export async function restoreStudyHistory(req: Request, res: Response): Promise<void> {
  const user = assertReader(req);
  const { at } = bodyOf(req);
  if (typeof at !== 'number' || !Number.isSafeInteger(at) || at <= 0 || at > Date.now()) {
    throw new InvalidRequestError('Expected the moment when the history was cleared');
  }
  await rememberHistory(AppDataSource, user.id, at);
  res.status(204).end();
}

export async function getStudyStats(req: Request, res: Response): Promise<void> {
  const user = assertUser(req);
  const { days, deck, timeZone } = req.query;
  const [range, only] = [readRange(days), await readDeck(user.id, deck)];
  res.json(await studyStats(AppDataSource, user.id, await settingsFor(user.id, timeZone), range, only));
}

/** What the cards are like now. */
export async function getCardStats(req: Request, res: Response): Promise<void> {
  const user = assertUser(req);
  const only = await readDeck(user.id, req.query.deck);
  res.json(await cardStats(AppDataSource, user.id, await settingsFor(user.id, req.query.timeZone), only));
}

/** Every day there is, how much was remembered and what is done today. */
export async function getStudyHistory(req: Request, res: Response): Promise<void> {
  const user = assertUser(req);
  const only = await readDeck(user.id, req.query.deck);
  res.json(await studyHistory(AppDataSource, user.id, await settingsFor(user.id, req.query.timeZone), only));
}

/** For the start page: every day of the last year, and the ones to come. */
export async function getStudyCalendar(req: Request, res: Response): Promise<void> {
  const user = assertUser(req);
  res.json(await studyCalendar(AppDataSource, user.id, await settingsFor(user.id, req.query.timeZone)));
}

/** Apart from the rest, because it takes longer with a long history. */
export async function getStudyWordsKnown(req: Request, res: Response): Promise<void> {
  const user = assertUser(req);
  const { days, deck, timeZone } = req.query;
  const [range, only] = [readRange(days), await readDeck(user.id, deck)];
  res.json(await wordsKnown(AppDataSource, user.id, await settingsFor(user.id, timeZone), range, only));
}

/** The history: every answer, the newest first, or those that a search, a deck or `failed` leaves. `until` is the study day
 * to begin at. */
export async function listStudyAnswers(req: Request, res: Response): Promise<void> {
  const user = assertUser(req);
  const { before = null, until, failed, q, kana, deck, timeZone, locale } = req.query;
  const limit = readBoundedInt(req.query.limit, { fallback: 30, min: 1, max: 100 });
  const day = until === undefined ? null : readBoundedInt(until, { fallback: 0, min: 0, max: 100_000 });
  if (limit === null || (before !== null && !isUuid(before) && !isLoggedId(before))) {
    throw new InvalidRequestError('limit must be a whole number and before the id of an answer');
  }
  if (until !== undefined && day === null) throw new InvalidRequestError('until must be the number of a day');
  const only = await readDeck(user.id, deck);
  const search = { q: textOf(q, MAX_SEARCH) ?? '', kana: textOf(kana, MAX_SEARCH) ?? null };
  const asked = { before, until: day, limit, failed: failed === '1', ...search, locale: localeOf(locale) };
  res.json(await answerPage(AppDataSource, user.id, await settingsFor(user.id, timeZone), asked, only));
}
