import type { DataSource } from 'typeorm';
import { RATING_FAILED } from '@brigadasos/nadeshiko-shared/study';
import { isAnkiDeck } from '@brigadasos/nadeshiko-shared/ankiDeck';
import { type ListedCard, type ListenWords, MOST_WORDS } from '@brigadasos/nadeshiko-shared/studyApi';
import { describeWords } from './browse';
import { CARD_COLUMNS, isNotPaused, kindCode, slippingSql, type StudyCardRow } from './cards';
import { pickScenes, sceneTitles, type StudyScene } from './scenes';
import { FORGETTING, recentScenes, sceneReader, type StudyReader } from './session';
import { daysOf } from './waiting';
import { todayOf, type StudySettings, dayOf, startOfDay } from './settings';
import { listedCards } from './theirAnki';

/** Words to hear away from the screen, on a walk or a train, each with a few of its scenes. */

const SCENES_PER_WORD = 3;

export interface ListenWord extends Pick<ListedCard, 'key' | 'headword' | 'reading' | 'furigana' | 'meaning'> {
  /** Best first. One that its cards showed lately is here only when there are no others. */
  scenes: StudyScene[];
}

export interface ListenList {
  words: ListenWord[];
  /** Every word there is, with the ones past the limit and the ones that no scene says. */
  total: number;
  /** False when they have not studied today: `today` brings the words of the last day they did. */
  isToday: boolean;
}

const ACTIVE = `c.suspended_at IS NULL AND c.removed_at IS NULL AND c.word_id IS NOT NULL AND c.kind <> ${kindCode('card')}`;

/** The last study day with an answer to a card they still have, or today. */
async function lastDay(db: DataSource, userId: number, settings: StudySettings): Promise<number> {
  const [last]: Array<{ at: Date | null }> = await db.query(
    `SELECT greatest(
       (SELECT r.reviewed_at FROM "StudyReview" r JOIN "StudyCard" c ON c.id = r.card_id
         WHERE r.user_id = $1 AND r.undone_at IS NULL AND r.rating > 0 AND ${ACTIVE}
         ORDER BY r.reviewed_at DESC LIMIT 1),
       (SELECT max(c.last_review_at) FROM ${listedCards(CARD_COLUMNS, true)} c
         WHERE c.source_id < 0 AND ${ACTIVE})) AS at`,
    [userId],
  );
  return last?.at ? dayOf(settings, last.at.getTime()) : todayOf(settings);
}

/** The cards answered since `$2`. Of one in their Anki, that it was failed there shows while it is learned again. */
const ANSWERED = `(
  SELECT card_id, false AS "inAnki", bool_or(rating = ${RATING_FAILED}) AS failed, bool_or(state_before = 0) AS met,
         max(reviewed_at) AS seen
    FROM "StudyReview" WHERE user_id = $1 AND reviewed_at >= $2 AND undone_at IS NULL AND rating > 0 GROUP BY card_id
  UNION ALL
  SELECT e.card_id, true, e.state = 3 OR EXISTS (
           SELECT 1 FROM "AnkiReview" r WHERE r.deck_id = e.deck_id AND r.card_id = e.card_id
              AND r.rating = ${RATING_FAILED} AND r.reviewed_at >= $2 AND r.undone_at IS NULL),
         false, e.last_review_at
    FROM "AnkiDeck" d JOIN "AnkiEntry" e ON e.deck_id = d.id WHERE d.user_id = $1 AND e.last_review_at >= $2)`;

/** The cards of each list, the ones to hear first at the start. */
function cardsOf(
  db: DataSource,
  userId: number,
  settings: StudySettings,
  words: ListenWords,
  day: number,
): Promise<StudyCardRow[]> {
  const select = (rest: string, ...params: string[]) =>
    db.query(`SELECT ${CARD_COLUMNS} FROM ${listedCards(CARD_COLUMNS, true)} c ${rest}`, [userId, ...params]);
  if (words === 'slipping') {
    const slipping = slippingSql(settings);
    return select(`WHERE ${ACTIVE} AND ${slipping} ORDER BY c.lapses DESC, c.difficulty DESC NULLS LAST, c.id`);
  }
  if (words === 'tomorrow') {
    const [, tomorrow, end] = daysOf(settings);
    return select(
      `WHERE ${ACTIVE} AND c.state <> 0 AND c.due_at >= $2 AND c.due_at < $3 AND ${isNotPaused(settings)}
       ORDER BY ${FORGETTING} DESC, c.id`,
      tomorrow,
      end,
    );
  }
  return select(
    `JOIN ${ANSWERED} r ON r.card_id = c.id AND r."inAnki" = (COALESCE(c.source_id, 0) < 0)
     WHERE ${ACTIVE} ${words === 'missed' ? 'AND r.failed' : ''} ORDER BY r.failed DESC, r.met DESC, r.seen DESC, c.id`,
    startOfDay(settings, day),
  );
}

export async function wordsToListen(
  db: DataSource,
  reader: StudyReader,
  settings: StudySettings,
  words: ListenWords,
  locale: 'en' | 'es',
): Promise<ListenList> {
  const today = todayOf(settings);
  const day = await lastDay(db, reader.id, settings);
  // A word can have two cards, one to read it and one to write it.
  const byWord = new Map<number, { card: StudyCardRow; cardIds: string[] }>();
  for (const card of await cardsOf(db, reader.id, settings, words, day)) {
    const word = byWord.get(card.word_id) ?? { card, cardIds: [] };
    if (!isAnkiDeck(card.source_id)) word.cardIds.push(card.id);
    byWord.set(card.word_id, word);
  }
  const first = [...byWord.values()].slice(0, MOST_WORDS);
  const [recent, context, described, titles] = await Promise.all([
    recentScenes(
      db,
      first.flatMap(({ cardIds }) => cardIds),
    ),
    sceneReader(db, reader),
    describeWords(
      db,
      first.map(({ card }) => card),
      locale,
    ),
    sceneTitles(
      db,
      reader.id,
      first.map(({ card }) => card.source_id),
    ),
  ]);
  const listed = first.map((word, i) => ({ ...word, described: described[i] as (typeof described)[number] }));
  const scenes = await pickScenes(
    db,
    listed.map(({ card, cardIds, described: { key } }) => ({
      key,
      wordId: card.word_id,
      recent: cardIds.flatMap((id) => recent.get(id) ?? []),
      // The same ones for the whole day: they may stop halfway and go on later.
      seed: card.word_id + today * 7919,
      count: SCENES_PER_WORD,
      days: card.state === 2 ? card.interval_days : 0,
      title: titles.get(card.source_id ?? 0),
    })),
    context,
  );
  const taken = new Set<string>();
  return {
    words: listed.flatMap(({ described: word }) => {
      const found = scenes.get(word.key);
      if (!found) return [];
      // A scene that says two of the words is only for the first one, unless the other has no more.
      const own = found.filter(({ segment }) => !taken.has(segment.publicId));
      for (const { segment } of own) taken.add(segment.publicId);
      return [{ ...word, scenes: own.length > 0 ? own : found }];
    }),
    total: byWord.size,
    isToday: day === today,
  };
}
