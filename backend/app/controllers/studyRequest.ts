import type { Request } from 'express';
import { parseStudyCardKey } from '@brigadasos/nadeshiko-shared/study';
import type { StudyHome } from '@brigadasos/nadeshiko-shared/studyApi';
import { isTimeZone } from '@brigadasos/nadeshiko-shared/studyDay';
import { AppDataSource } from '@config/database';
import { logger } from '@config/log';
import { AccessDeniedError, InvalidRequestError } from '@app/errors';
import { assertUser } from '@app/middleware/authentication';
import type { User } from '@app/models';
import { readPositiveInt } from '@app/controllers/readRequestInt';
import { studyHome } from '@app/services/study/home';
import { loadStudySettings, updateStudySettings, type StudySettings } from '@app/services/study/settings';
import { endCatchUp } from '@app/services/study/workload';
import { recordOf } from '@brigadasos/nadeshiko-shared/records';

/** Reading requests to the study area, and what several of them answer: what its controllers share. */

export type Body = Record<string, unknown>;

export const bodyOf = (req: Request): Body => recordOf(req.body);

/** The reader a page belongs to. One left open keeps sending after someone else signs in on the same browser. */
export function assertReader(req: Request): User {
  const user = assertUser(req);
  const { reader } = bodyOf(req);
  if (reader !== undefined && Number(reader) !== user.id) {
    throw new AccessDeniedError('This session belongs to another account.');
  }
  return user;
}

export const localeOf = (raw: unknown): 'en' | 'es' => (raw === 'es' ? 'es' : 'en');
export const isUuid = (value: unknown): value is string =>
  typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
export const isPublicId = (value: unknown): value is string => typeof value === 'string' && /^[\w-]{1,64}$/.test(value);

/** Control characters and half letters, which Postgres refuses. */
export const UNWRITABLE = /(?![\n\t])[\p{Cc}\p{Cs}]/gu;

/** Text of at most `max` letters without those. */
export const textOf = (value: unknown, max: number): string | undefined =>
  typeof value === 'string' ? value.slice(0, max).replace(UNWRITABLE, '').trim() || undefined : undefined;

/** An id of ours, or null: Postgres has no room for a larger one. */
export function readId(raw: unknown): number | null {
  const id = readPositiveInt(raw);
  return id !== null && id <= 2_147_483_647 ? id : null;
}

export function readKeys(raw: unknown, max: number): string[] {
  if (!Array.isArray(raw) || raw.length > max || raw.some((key) => !parseStudyCardKey(key))) {
    throw new InvalidRequestError(`Expected up to ${max} card keys`);
  }
  return [...new Set(raw as string[])];
}

/** The reader's settings, on the clock of the device in use unless they fixed one. */
export async function settingsFor(userId: number, timeZone: unknown): Promise<StudySettings> {
  const settings = await loadStudySettings(AppDataSource, userId);
  if (!isTimeZone(timeZone) || !settings.options.autoTimeZone || timeZone === settings.timeZone) return settings;
  if (!settings.started) return { ...settings, timeZone };
  return updateStudySettings(AppDataSource, userId, { timeZone });
}

/** What saves something done to a card answers with the start page too, when the page asks: whoever goes back to it finds
 * it as it is after that. */
export async function withHome<Answer extends object>(
  req: Request,
  user: User,
  answer: Answer,
): Promise<Answer & { home?: StudyHome }> {
  if (bodyOf(req).home !== true) return answer;
  try {
    const settings = await endCatchUp(AppDataSource, user.id, await loadStudySettings(AppDataSource, user.id));
    return { ...answer, home: await studyHome(AppDataSource, user, settings) };
  } catch (err) {
    // It is saved all the same, and the page asks for the rest.
    logger.error({ err, userId: user.id }, 'Could not say how the start page is after an answer');
    return answer;
  }
}
