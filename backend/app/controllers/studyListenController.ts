import type { Request, Response } from 'express';
import { LISTEN_WORDS } from '@brigadasos/nadeshiko-shared/studyApi';
import { AppDataSource } from '@config/database';
import { InvalidRequestError } from '@app/errors';
import { assertUser } from '@app/middleware/authentication';
import { localeOf, settingsFor } from '@app/controllers/studyRequest';
import { wordsToListen } from '@app/services/study/listen';

/** The reader's words with scenes to listen to away from the screen (task 73). */
export async function getStudyListen(req: Request, res: Response): Promise<void> {
  const user = assertUser(req);
  const words = LISTEN_WORDS.find((one) => one === req.query.words);
  if (!words) throw new InvalidRequestError(`Expected words to be one of: ${LISTEN_WORDS.join(', ')}`);
  const settings = await settingsFor(user.id, req.query.timeZone);
  res.json(await wordsToListen(AppDataSource, user, settings, words, localeOf(req.query.locale)));
}
