import type { Request, Response } from 'express';
import { recordOf } from '@brigadasos/nadeshiko-shared/records';
import { WORD_POOL } from '@app/services/welcome/pool';
import { START_LEVELS, isStartLevel } from '@brigadasos/nadeshiko-shared/startLevels';
import type { WelcomeAnswer, WelcomeUndo } from '@brigadasos/nadeshiko-shared/welcomeApi';
import { WORD_TEST_LENGTH } from '@brigadasos/nadeshiko-shared/wordTest';
import { AppDataSource } from '@config/database';
import { InvalidRequestError } from '@app/errors';
import { assertUser } from '@app/middleware/authentication';
import { assertReader, bodyOf, localeOf, readId } from '@app/controllers/studyRequest';
import { saveWordTest, saveZero, undoWordTest, welcomeResult, wordsKnown } from '@app/services/welcome/result';
import { welcomeWords } from '@app/services/welcome/words';

/** The welcome of a new account (`/welcome`): a short word test and what it changes in their vocabulary. */

/** As high as the vocabulary tool takes it. */
const MAX_RANK = 50_000;
/** As the test writes it, with the microseconds that a `Date` would lose. */
const MOMENT = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3,6}Z$/;
const levels = new Set<unknown>(START_LEVELS.flatMap(({ lists }) => lists));
const pool = new Map(WORD_POOL.map((word) => [word.id, word]));

function readAnswers(raw: unknown): WelcomeAnswer[] {
  if (!Array.isArray(raw) || raw.length > WORD_TEST_LENGTH) {
    throw new InvalidRequestError(`Expected up to ${WORD_TEST_LENGTH} answers`);
  }
  const answers = raw.map((one: unknown): WelcomeAnswer => {
    const { id, known, madeUp } = recordOf(one);
    const wordId = readId(id);
    if (
      wordId === null ||
      !pool.has(wordId) ||
      (madeUp === true && !pool.get(wordId)?.madeUp) ||
      typeof known !== 'boolean'
    )
      throw new InvalidRequestError('Expected a word and an answer');
    return { id: wordId, known, ...(madeUp === true ? { madeUp } : {}) };
  });
  if (new Set(answers.map(({ id }) => id)).size < answers.length) {
    throw new InvalidRequestError('Expected each word once');
  }
  return answers;
}

const isRank = (rank: unknown): boolean => rank === 0 || (readId(rank) ?? Infinity) <= MAX_RANK;
const arePoolWords = (ids: unknown): ids is number[] =>
  Array.isArray(ids) && ids.length <= WORD_TEST_LENGTH && ids.every((id) => pool.has(id));

function readUndo(raw: unknown): WelcomeUndo {
  const { at, rank, lists, marked, turned } = recordOf(raw);
  const { before, after } = recordOf(rank);
  if (
    typeof at !== 'string' ||
    !MOMENT.test(at) ||
    Number.isNaN(Date.parse(at)) ||
    (before !== null && !isRank(before)) ||
    !isRank(after) ||
    !Array.isArray(lists) ||
    lists.length > levels.size ||
    !lists.every((slug) => levels.has(slug)) ||
    !arePoolWords(marked) ||
    !arePoolWords(turned)
  ) {
    throw new InvalidRequestError('Expected what the test changed');
  }
  return { at, rank: { before: before as number | null, after: after as number }, lists, marked, turned };
}

export async function getWelcome(req: Request, res: Response): Promise<void> {
  assertUser(req);
  res.json(await welcomeWords(AppDataSource, localeOf(req.query.locale)));
}

export async function saveWelcomeTest(req: Request, res: Response): Promise<void> {
  const user = assertReader(req);
  const { level, answers: raw, undo, locale } = bodyOf(req);
  if (!isStartLevel(level)) throw new InvalidRequestError('Expected a level');
  const answers = readAnswers(raw);
  const saved = await saveWordTest(
    AppDataSource,
    user.id,
    level,
    answers,
    undo === undefined ? undefined : readUndo(undo),
  );
  res.json(await welcomeResult(AppDataSource, user, saved, answers, localeOf(locale)));
}

/** For a reader who starts from nothing: there is no test to take. */
export async function saveWelcomeZero(req: Request, res: Response): Promise<void> {
  const user = assertReader(req);
  const { undo } = bodyOf(req);
  await saveZero(AppDataSource, user.id, undo === undefined ? undefined : readUndo(undo));
  res.status(204).end();
}

export async function undoWelcomeTest(req: Request, res: Response): Promise<void> {
  const user = assertReader(req);
  await undoWordTest(AppDataSource, user.id, readUndo(bodyOf(req).undo));
  res.json(await wordsKnown(AppDataSource, user.id));
}

/** For a reader who brought their words from somewhere else. Nothing changes. */
export async function getWordsBrought(req: Request, res: Response): Promise<void> {
  const user = assertUser(req);
  const brought = await wordsKnown(AppDataSource, user.id);
  res.json(await welcomeResult(AppDataSource, user, brought, [], localeOf(req.query.locale)));
}
