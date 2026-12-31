import type { DataSource } from 'typeorm';
import { ankiDeckNumber, isAnkiDeck } from '@brigadasos/nadeshiko-shared/ankiDeck';
import { RATING_FAILED } from '@brigadasos/nadeshiko-shared/study';
import type { AnsweredDay, AnswerPage, GivenAnswer } from '@brigadasos/nadeshiko-shared/studyApi';
import { loadDecks } from '@app/services/anki/deck/deck';
import { deckDone } from '@app/services/anki/deck/history';
import { type LatestAnswer, latestInAnki, logCard, type LogPlace } from '@app/services/anki/deck/log';
import { type CardSearch, describeWords, searchSql, standingsOf } from './browse';
import type { OnlyDeck } from './decks';
import { REVIEW_ORIGIN, originName } from './reviews';
import { dayOf, startOfDay, type StudySettings, todayOf } from './settings';
import { isIn } from './stats';
import { cardsInAnki, COUNTED_IN_ANKI } from './theirAnki';

/** Every answer of a reader, here and in their Anki, as a list to look through. */

export interface AskedAnswers extends Partial<Pick<CardSearch, 'q' | 'kana'>> {
  /** The id of the last one already shown. */
  before: string | null;
  /** Without that: the study day to begin at. */
  until?: number | null;
  limit: number;
  /** Only the ones that were not known. */
  failed?: boolean;
  locale: 'en' | 'es';
}

/** What an answer given in their Anki is called here: its deck, and when it was given, which is its number there. */
const loggedId = ({ deck, at }: LogPlace): string => `anki:${deck}:${at}`;
const LOGGED_ID = /^anki:(\d{1,9}):(\d{1,15})$/;
export const isLoggedId = (id: unknown): id is string => typeof id === 'string' && LOGGED_ID.test(id);

/** The place of an answer in the list, for the ones given here and for the ones given there. Of the same moment, first come
 * the ones given here. */
interface AnswerPlace {
  at: string;
  id: string;
  inAnki: LogPlace;
}

const BEFORE_ANY_ID = '00000000-0000-0000-0000-000000000000';
const BEGINNING: AnswerPlace = { at: 'infinity', id: BEFORE_ANY_ID, inAnki: { at: Number.POSITIVE_INFINITY, deck: 0 } };

/** Where a study day ends. */
function endOfDay(settings: StudySettings, day: number): AnswerPlace {
  const at = startOfDay(settings, day + 1);
  return { at, id: BEFORE_ANY_ID, inAnki: { at: Date.parse(at), deck: 0 } };
}

/** Null when the reader has no such answer. */
async function placeOf(db: DataSource, userId: number, id: string): Promise<AnswerPlace | null> {
  const [, deck, given] = LOGGED_ID.exec(id) ?? [];
  if (deck && given) {
    const inAnki = { at: Number(given), deck: Number(deck) };
    return { at: new Date(inAnki.at).toISOString(), id: BEFORE_ANY_ID, inAnki };
  }
  const [answer]: Array<{ at: string; ms: number }> = await db.query(
    `SELECT reviewed_at::text AS at, floor(extract(epoch FROM reviewed_at) * 1000)::float8 AS ms
       FROM (SELECT reviewed_at FROM "StudyReview" WHERE user_id = $1 AND client_id = $2
             UNION ALL SELECT reviewed_at FROM "AnkiReview" WHERE user_id = $1 AND client_id = $2) answer LIMIT 1`,
    [userId, id],
  );
  return answer ? { at: answer.at, id, inAnki: { at: answer.ms, deck: Number.POSITIVE_INFINITY } } : null;
}

/** With the reader as `$1` and the answers as `r`: the last `$4` ones before a place. */
const BEFORE_PLACE = `(r.reviewed_at, r.client_id) < ($2::timestamptz, $3::uuid)
  ORDER BY r.reviewed_at DESC, r.client_id DESC LIMIT $4`;

type AnswerRow = Parameters<typeof describeWords>[1][number] & {
  answer: string;
  at: number;
  rating: number;
  origin: number;
};

type FoundCard = { id: string; deck: number };
/** The cards that a search finds, here and in the decks of their Anki, or null when nothing is looked for. */
async function foundCards(
  db: DataSource,
  userId: number,
  { q = '', kana = null }: Pick<AskedAnswers, 'q' | 'kana'>,
): Promise<{ here: FoundCard[]; there: FoundCard[] } | null> {
  if (!q) return null;
  const params: unknown[] = [userId];
  const { found, whole } = searchSql({ q, kana }, (value) => `$${params.push(value)}`);
  const among = (cards: string): Promise<FoundCard[]> =>
    db.query(`SELECT c.id, -c.source_id AS deck, ${whole} AS whole FROM ${cards} c WHERE ${found}`, params);
  const [here, there] = await Promise.all([
    among('(SELECT * FROM "StudyCard" WHERE user_id = $1)'),
    among(`(${cardsInAnki()})`),
  ]);
  return { here, there };
}

/** The reader's answers from a place on, the newest first, and one more to know whether there are others. */
async function answersFrom(
  db: DataSource,
  userId: number,
  place: AnswerPlace,
  { limit, failed = false, q, kana }: AskedAnswers,
  only: OnlyDeck | null,
): Promise<AnswerRow[]> {
  const found = await foundCards(db, userId, { q, kana });
  const idsOf = (cards: readonly FoundCard[]) => cards.map(({ id }) => id);
  const params: unknown[] = [userId, place.at, place.id, limit + 1];
  const param = (value: unknown) => `$${params.push(value)}`;
  const isAsked = failed ? `r.rating = ${RATING_FAILED}` : 'r.rating > 0';
  const isFound = found ? `r.card_id = ANY(${param(idsOf(found.here))}::bigint[])` : 'TRUE';
  const isFoundThere = found
    ? `(r.deck_id, r.card_id) IN (SELECT * FROM unnest(${param(found.there.map(({ deck }) => deck))}::int[],
         ${param(idsOf(found.there))}::bigint[]))`
    : 'TRUE';
  const inDecks = only ? [only.anki] : (await loadDecks(db, userId)).map(({ id }) => id);
  const [here, there]: [Array<Omit<AnswerRow, 'at'> & { reviewed_at: Date }>, LatestAnswer[]] = await Promise.all([
    db.query(
      `(SELECT r.client_id AS answer, r.reviewed_at, r.rating, r.origin, c.id, c.word_id,
               c.reading, c.kind, c.meaning, c.note, c.source_id
          FROM "StudyReview" r JOIN "StudyCard" c ON c.id = r.card_id
         WHERE r.user_id = $1 AND r.undone_at IS NULL AND r.forgotten_at IS NULL AND ${isAsked} AND ${isIn(only)}
           AND ${isFound} AND NOT ${COUNTED_IN_ANKI} AND ${BEFORE_PLACE})
       UNION ALL
       (SELECT r.client_id, r.reviewed_at, r.rating, ${REVIEW_ORIGIN.WEB}, e.card_id, e.word_id, e.reading, 0,
               NULL, e.word, -r.deck_id
          FROM "AnkiReview" r JOIN "AnkiEntry" e ON e.deck_id = r.deck_id AND e.card_id = r.card_id
         WHERE r.user_id = $1 AND r.undone_at IS NULL AND r.forgotten_at IS NULL AND r.refused IS NULL AND ${isAsked}
           AND ${only ? `r.deck_id = ${only.anki}` : 'TRUE'} AND ${isFoundThere} AND ${BEFORE_PLACE})
       ORDER BY reviewed_at DESC, answer DESC LIMIT $4`,
      params,
    ),
    latestInAnki(db, userId, inDecks, {
      before: place.inAnki,
      limit: limit + 1,
      failed,
      cards: found && new Set(found.there.map(({ deck, id }) => logCard(deck, id))),
    }),
  ]);
  return [
    ...here.map(({ reviewed_at, ...row }) => ({ ...row, at: reviewed_at.getTime() })),
    ...there.map(({ at, rating, deck, card, word, reading, wordId }) => ({
      ...{ answer: loggedId({ deck, at }), at, rating, origin: REVIEW_ORIGIN.ANKI },
      ...{
        id: card,
        word_id: wordId ?? 0,
        reading,
        kind: 0,
        meaning: null,
        note: word,
        source_id: ankiDeckNumber(deck),
      },
    })),
  ].sort((a, b) => b.at - a.at);
}

/** All that was answered on each of these study days. */
async function answeredOn(
  db: DataSource,
  userId: number,
  settings: StudySettings,
  days: readonly number[],
  only: OnlyDeck | null,
): Promise<AnsweredDay[]> {
  if (days.length === 0) return [];
  const [here, there]: [AnsweredDay[], Awaited<ReturnType<typeof deckDone>>] = await Promise.all([
    db.query(
      `SELECT d.day, count(*)::int AS answers, count(*) FILTER (WHERE r.rating = ${RATING_FAILED})::int AS failed,
              (sum(r.duration_ms) / 60000.0)::float8 AS minutes
         FROM unnest($2::int[], $3::timestamptz[], $4::timestamptz[]) AS d(day, begins, ends)
         JOIN "StudyReview" r ON r.user_id = $1 AND r.reviewed_at >= d.begins AND r.reviewed_at < d.ends
        WHERE r.undone_at IS NULL AND r.forgotten_at IS NULL AND r.rating > 0 AND ${isIn(only)} AND NOT ${COUNTED_IN_ANKI}
        GROUP BY d.day`,
      [userId, days, days.map((day) => startOfDay(settings, day)), days.map((day) => startOfDay(settings, day + 1))],
    ),
    deckDone(db, userId, settings, only?.anki),
  ]);
  return days.map((day) => {
    const own = here.find((one) => one.day === day);
    const theirs = there.find((one) => one.day === day);
    const failedThere = Object.values(theirs?.kinds ?? {}).reduce((sum, { buttons }) => sum + (buttons[0] ?? 0), 0);
    return {
      day,
      answers: (own?.answers ?? 0) + (theirs?.answers ?? 0),
      failed: (own?.failed ?? 0) + failedThere,
      minutes: (own?.minutes ?? 0) + (theirs?.minutes ?? 0),
    };
  });
}

/** One page of the history. */
export async function answerPage(
  db: DataSource,
  userId: number,
  settings: StudySettings,
  asked: AskedAnswers,
  only: OnlyDeck | null = null,
): Promise<AnswerPage> {
  const { before, until = null, limit, locale } = asked;
  const today = todayOf(settings);
  const place =
    before !== null
      ? await placeOf(db, userId, before)
      : until === null
        ? BEGINNING
        : endOfDay(settings, Math.min(until, today));
  if (!place) return { answers: [], more: false, today, days: [] };
  const rows = await answersFrom(db, userId, place, asked, only);
  const page = rows.slice(0, limit);
  const idsOf = (inAnki: boolean) =>
    page.filter((row) => isAnkiDeck(row.source_id) === inAnki).map((row) => String(row.id));
  const days = [...new Set(page.map(({ at }) => dayOf(settings, at)))];
  const [words, standings, standingsThere, totals] = await Promise.all([
    describeWords(db, page, locale),
    standingsOf(db, userId, settings, { ids: idsOf(false), inAnki: false }),
    standingsOf(db, userId, settings, { ids: idsOf(true), inAnki: true }),
    asked.q || asked.failed ? [] : answeredOn(db, userId, settings, days, only),
  ]);
  return {
    more: rows.length > limit,
    today,
    days: totals,
    answers: page.map((row, i): GivenAnswer => {
      const { answer: id, at, rating, origin } = row;
      const standing = (isAnkiDeck(row.source_id) ? standingsThere : standings).get(String(row.id)) ?? 'removed';
      const given = { at, day: dayOf(settings, at), rating, origin: originName(origin) };
      return { id, ...(words[i] as (typeof words)[number]), ...given, standing };
    }),
  };
}
