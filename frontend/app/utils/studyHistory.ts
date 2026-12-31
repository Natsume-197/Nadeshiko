import type { AnswerPage } from '@brigadasos/nadeshiko-shared/studyApi';
import { DAY_MS, studyDayIso } from '@brigadasos/nadeshiko-shared/studyDay';
import type { LocationQuery, LocationQueryRaw } from 'vue-router';
import { romajiToKana } from '#shared/utils/learnSearch';
import { deviceTimeZone, STUDY_API } from '~/utils/study';
import { readId } from '~/utils/studyCards';

/** Every answer of the reader as a list to look through (`/v1/user/study/stats/answers`): its address and its call. */

export interface AnswerListing {
  q: string;
  /** Only the ones that were not known. */
  failed: boolean;
  deck: number | null;
  /** The study day it begins at, back from there. Null for today. */
  day: number | null;
}

export const EVERY_ANSWER: AnswerListing = { q: '', failed: false, deck: null, day: null };
/** Answers in a page, and the most that the server gives at once. */
export const ANSWERS_PER_PAGE = 40;
export const MOST_ANSWERS = 100;

/** The study day of `2026-12-21`, or null. */
export function dayOfIso(iso: unknown): number | null {
  if (typeof iso !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(iso)) return null;
  const at = Date.parse(iso);
  return at >= 0 ? at / DAY_MS : null;
}

/** The list an address asks for. What it gets wrong counts as not said. */
export const readAnswerListing = (query: LocationQuery): AnswerListing => ({
  q: typeof query.q === 'string' ? query.q : '',
  failed: query.failed === '1',
  deck: readId(query.deck),
  day: dayOfIso(query.day),
});

/** The address of a list, without what is usual. */
export const answerListingQuery = ({ q, failed, deck, day }: AnswerListing): LocationQueryRaw => ({
  ...(q ? { q } : {}),
  ...(failed ? { failed: 1 } : {}),
  ...(deck === null ? {} : { deck }),
  ...(day === null ? {} : { day: studyDayIso(day) }),
});

/** The page of the history with some of it. */
export const historyOf = (listing: Partial<AnswerListing>) => ({
  path: '/study/history',
  query: answerListingQuery({ ...EVERY_ANSWER, ...listing }),
});

/** A page of it, after the answer `before`. */
export function askAnswers(
  { q, failed, deck, day }: AnswerListing,
  { before, limit, locale }: { before?: string; limit: number; locale: 'en' | 'es' },
  signal: AbortSignal,
): Promise<AnswerPage> {
  const search = q ? { q, kana: romajiToKana(q) || undefined } : {};
  const only = { failed: failed ? 1 : undefined, deck: deck ?? undefined, until: day ?? undefined };
  const query = { ...search, ...only, before, limit, locale, timeZone: deviceTimeZone() };
  return $fetch<AnswerPage>(`${STUDY_API}/stats/answers`, { query, signal });
}
