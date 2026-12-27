import type { Request, Response } from 'express';
import { ROUND_LATE, ROUND_LIMITS } from '@brigadasos/nadeshiko-shared/studyApi';
import { AppDataSource } from '@config/database';
import { InvalidRequestError } from '@app/errors';
import { assertUser } from '@app/middleware/authentication';
import { assertReader, bodyOf, settingsFor } from '@app/controllers/studyRequest';
import { endRounds, extendRounds, roundsState, startRounds } from '@app/services/study/rounds';

/** Today's cards in rounds (task 73). */

function readWithin(value: unknown, [min, max]: readonly [number, number]): number {
  if (!Number.isInteger(value) || (value as number) < min || (value as number) > max) {
    throw new InvalidRequestError('Invalid study rounds');
  }
  return value as number;
}

export async function getStudyRounds(req: Request, res: Response): Promise<void> {
  const user = assertUser(req);
  res.json(await roundsState(AppDataSource, user, await settingsFor(user.id, req.query.timeZone)));
}

export async function startStudyRounds(req: Request, res: Response): Promise<void> {
  const user = assertReader(req);
  const { minutes, every, cards, late: asked } = bodyOf(req);
  const late = ROUND_LATE.find((one) => one === asked);
  if (!late) throw new InvalidRequestError('Invalid study rounds');
  const settings = await startRounds(AppDataSource, user.id, {
    minutes: readWithin(minutes, ROUND_LIMITS.minutes),
    every: readWithin(every, ROUND_LIMITS.every),
    cards: cards === null ? null : readWithin(cards, ROUND_LIMITS.cards),
    late,
  });
  res.json(await roundsState(AppDataSource, user, settings));
}

export async function extendStudyRounds(req: Request, res: Response): Promise<void> {
  const user = assertReader(req);
  const minutes = readWithin(bodyOf(req).minutes, ROUND_LIMITS.minutes);
  res.json(await roundsState(AppDataSource, user, await extendRounds(AppDataSource, user.id, minutes)));
}

export async function endStudyRounds(req: Request, res: Response): Promise<void> {
  await endRounds(AppDataSource, assertReader(req).id);
  res.status(204).end();
}
