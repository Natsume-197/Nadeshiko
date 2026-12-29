import { Cache, createCacheNamespace } from '@lib/cache';
import { parseStudyCardKey, studyCardKey } from '@brigadasos/nadeshiko-shared/study';
import { NotFoundError } from '@app/errors';
import { addCards, isFree, isNotPaused, loadCardsByKey } from './cards';
import type { Db } from './db';
import type { StudySettings } from './settings';
import { askedInAnki, readInAnki } from './theirAnki';
import { DAY_MS } from '@brigadasos/nadeshiko-shared/studyDay';

/**
 * A second card for a word that is well read already: the scene is heard, without its text or its picture. It has dates
 * of its own and never comes on the same day as the word's reading card.
 */

/** Days between reviews a reading card needs before its word is practised by ear. */
const SETTLED_DAYS = 7;
/** A card by ear that is this many days late comes on the same day as the reading card. */
const LATE_DAYS = 3;
/** The words of a reader without a scene to practise them by ear with. They are looked at again the next day. */
const WITHOUT_SCENE = createCacheNamespace('studyWithoutClearScene', 2_000);

const withoutScene = (userId: number, today: string): number[] =>
  Cache.get<number[]>(WITHOUT_SCENE, `${userId}:${today}`) ?? [];
export const noClearScene = (userId: number, today: string, wordIds: readonly number[]): void =>
  Cache.set(WITHOUT_SCENE, `${userId}:${today}`, [...withoutScene(userId, today), ...wordIds], DAY_MS);
export const forgetWithoutScene = (): void => Cache.deleteWhere(WITHOUT_SCENE, () => true);

/** Whether a card takes the study day that began at `today`: it is still to be begun, it was answered, its day has come,
 * or it had and the reader said "Not today". The shortest day has 23 hours. */
const takesDay = (
  card: 'c' | 'o',
  today: string,
) => `(${card}.state = 0 OR ${card}.last_review_at >= ${today}::timestamptz
  OR least(${card}.due_at, ${card}.last_review_at + ${card}.interval_days * interval '24 hours')
     < ${today}::timestamptz + interval '23 hours')`;

/** Whether the other card of the same word as `c`, the one to read or the one by ear, takes the day. The one to read can
 * be in the Anki of the reader, who is `$1`. */
export const otherToday = (today: string): string => `(EXISTS (
  SELECT 1 FROM "StudyCard" o
   WHERE o.user_id = c.user_id AND o.word_id = c.word_id AND o.kind <> c.kind
     AND o.suspended_at IS NULL AND o.removed_at IS NULL AND ${takesDay('o', today)} AND NOT ${askedInAnki('o')})
  OR c.kind = 1 AND ${readInAnki(today)})`;

/** Leaves out the cards by ear that wait for another day because their word is read on this one. The ones answered today
 * go on being learned, and one that is late enough does not wait: that is counted in hours, and not all days have 24. */
export const inTurn = (today: string): string =>
  `(c.kind <> 1 OR coalesce(c.last_review_at >= ${today}::timestamptz, false) OR NOT ${otherToday(today)}
    OR c.state = 2 AND c.due_at < ${today}::timestamptz - interval '${LATE_DAYS * 24 - 12} hours')`;

/** New cards by ear allowed on a day with `done` of them started: the daily amount, or the `saved` ones the reader made
 * by hand if they are more. None while they catch up. */
export const byEarLeft = ({ options }: StudySettings, done: number, saved: number): number =>
  options.catchUp ? 0 : Math.max(saved, options.listening - done);

/** The words to begin with by ear, the best known first. Which of them have a scene for it is still to be seen. One that
 * went away with its deck and was learned again in another begins again by ear too. */
export async function wordsForEar(
  db: Db,
  userId: number,
  settings: StudySettings,
  today: string,
  limit: number,
  exclude: readonly number[] = [],
): Promise<Array<{ wordId: number; reading: string; sourceId: number | null; deckId: number | null }>> {
  if (limit <= 0) return [];
  return db.query(
    `SELECT c.word_id AS "wordId", c.reading, c.source_id AS "sourceId", c.deck_id AS "deckId" FROM "StudyCard" c
      WHERE c.user_id = $1 AND c.kind = 0 AND c.state = 2 AND c.interval_days >= ${SETTLED_DAYS}
        AND c.suspended_at IS NULL AND c.removed_at IS NULL AND c.word_id <> ALL($4::int[])
        AND NOT ${takesDay('c', '$2')} AND NOT ${readInAnki('$2')} AND ${isNotPaused(settings)}
        AND NOT EXISTS (SELECT 1 FROM "StudyCard" e
                         WHERE e.user_id = $1 AND e.word_id = c.word_id AND e.kind = 1 AND NOT ${isFree('e')})
      ORDER BY c.interval_days DESC, c.id LIMIT $3`,
    [userId, today, limit, [...exclude, ...withoutScene(userId, today)]],
  );
}

/** Gives a word a card by ear because the reader asks for it, whatever they set for a day. */
export async function practiseByEar(db: Db, userId: number, key: string): Promise<{ key: string; added: boolean }> {
  const word = parseStudyCardKey(key);
  const read = (await loadCardsByKey(db, userId, [key])).get(key);
  if (!word || word.wordId < 0 || !read) throw new NotFoundError('Card not found');
  const { wordId, reading } = word;
  const [card] = await addCards(db, userId, [
    { wordId, reading, kind: 'listening', origin: 'word', sourceId: read.source_id, deckId: read.deck_id },
  ]);
  return card ?? { key: studyCardKey(wordId, reading, 'listening'), added: false };
}
