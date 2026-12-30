import type { DataSource } from 'typeorm';
import { FREE_DAILY_STUDY_SCENES } from '@brigadasos/nadeshiko-shared/smartSearchAccess';
import {
  type CardsLeft,
  countCards,
  dealCards,
  isSlipping,
  newSchedule,
  parseStudyCardKey,
  RATING_FAILED,
  studyCardKey,
  isKanaTarget,
  type StudySchedule,
} from '@brigadasos/nadeshiko-shared/study';
import { exercises } from './kanji';
import type { DeckSettings, StudyCounts, KanjiExercise } from '@brigadasos/nadeshiko-shared/studyApi';
import { config } from '@config/config';
import type { User } from '@app/models';
import { describeWords, loadWordsById, type DictionaryCandidate } from '@app/services/dictionary/identify';
import { withPitchAudio } from '@app/services/dictionary/pitchAudio/audioUrl';
import { wordSummaries } from '@app/services/dictionary/vocabulary';
import { getCachedUserVocabulary } from '@app/services/vocabulary/repository';
import type { CachedUserVocabulary } from '@app/services/vocabulary/types';
import {
  CARD_COLUMNS,
  comesUp,
  keyOfRow,
  loadCardsByKey,
  loadDayLoad,
  loadFailures,
  scheduleOfRow,
  type StudyCardRow,
  resolveReadings,
} from './cards';
import { pickScenes, RECENT_SCENES, type SceneReader, type SceneRequest, type StudyScene } from './scenes';
import { describeOwn, hasOwnScene, loadOwn, ownAddress, type OwnRow, type OwnScene } from './own/scenes';
import { loadStudySettings, todayOf, type StudySettings } from './settings';
import { byDeck, loadDecks, ownSettings } from './decks';
import { inTurn, noClearScene, wordsForEar } from './listening';
import { countNewLater, loadSupply, type NewWord, newWordsToday } from './newWords';
import { hasPlus } from '../vocabulary/quota';
import { sceneCounts } from './sources';
import { countedAs } from './spokenWords';
import { countsOf, type Day, daysOf, isEarly, loadDay, roomForReviews, roomsForAnswers } from './waiting';

export type StudyReader = Pick<User, 'id' | 'preferences' | 'vocabularyRevision'> &
  Partial<Pick<User, 'tierId' | 'role'>>;

export interface StudySessionCard {
  key: string;
  /** The deck it is in, or that brings it when it has no card yet. */
  deck: number | null;
  /** The source that gave the word. Null for one that the reader saved or brought. */
  source: number | null;
  schedule: StudySchedule;
  word: DictionaryCandidate | Pick<DictionaryCandidate, 'id' | 'headword'>;
  kanji?: KanjiExercise;
  scene: StudyScene | null;
  /** What the card had in another app, when it shows that in place of a scene. */
  own: OwnScene | null;
  /** Address of the sound of the word that it had there. */
  wordSound: string | null;
  /** Its front is the sound of the scene, without its text or its picture. */
  byEar: boolean;
  /** Another word our scenes use is written the same (何 なに, なん), so the word alone does not say which one it is. */
  ambiguous: boolean;
  /** It was failed once more, as many times as the reader said or every third one after that: the page offers help with
   * the word. */
  slipping: boolean;
  /** Times it was failed today, for a reader who leaves a word for the next day after some. */
  failed: number;
  pinned: boolean;
  meaning: string | null;
  note: string | null;
}

export interface Slot {
  key: string;
  wordId: number;
  schedule: StudySchedule;
  /** Null for a word that has no card yet. */
  row: StudyCardRow | null;
  segmentId: number | null;
  sourceId: number | null;
  deckId: number | null;
  /** The scene it was chosen for. */
  scene?: StudyScene;
}

/** A word that has no card yet. */
export const newSlot = (
  key: string,
  wordId: number,
  from: Partial<Pick<Slot, 'segmentId' | 'sourceId' | 'deckId' | 'scene'>> = {},
): Slot => ({
  key,
  wordId,
  schedule: newSchedule(Date.now()),
  row: null,
  segmentId: null,
  sourceId: null,
  deckId: null,
  ...from,
});

export const slotOf = (row: StudyCardRow): Slot => ({
  key: keyOfRow(row),
  wordId: row.word_id,
  schedule: scheduleOfRow(row),
  row,
  segmentId: row.segment_id,
  sourceId: row.source_id,
  deckId: row.deck_id,
});

/** Grows as a card is forgotten. */
export const FORGETTING = `extract(epoch FROM now() - c.last_review_at) / GREATEST(c.stability, 0.01)`;
/** The order reviews come in. What an order leaves alike is mixed in another way each study day. */
const ORDER_SQL: Record<StudySettings['options']['order'], string> = {
  // Older days first; within a day in no fixed order, or cards learned together would always come together.
  due: `date_trunc('day', c.due_at),`,
  // The ones about to be lost first, for readers with a backlog.
  fragile: `${FORGETTING} DESC,`,
  sure: `${FORGETTING},`,
  hardest: 'c.difficulty DESC NULLS LAST,',
  easiest: 'c.difficulty NULLS LAST,',
  common: '(SELECT f.rank FROM dict.frequency f WHERE f.word_id = c.word_id) NULLS LAST,',
  random: '',
};
export function reviewOrder(settings: StudySettings): string {
  const { catchUp, order } = settings.options;
  // While catching up, the ones most likely to be remembered: it keeps the most words in the time there is.
  return `${ORDER_SQL[catchUp ? 'sure' : order]} hashtext(c.id::text || '${todayOf(settings)}'), c.id`;
}

/** Learning cards count from a little before their minutes are up: the page shows them early only when nothing else is
 * left, and so a session picked up on another device finds them too. */
const learningDue = ({ options }: StudySettings) => `due_at <= now() + interval '${options.learnAhead} minutes'`;

/** Reviews to do now: the ones whose day has come and, when the days are given, the ones brought forward. */
const reviewsNow = (...days: [string, string, string]) => `(state = 2 AND due_at <= now() OR ${isEarly(...days)})`;
/** Instead of the days, when nothing is brought forward. */
const NO_DAYS = [null, null, null];
/** With one, only its cards. */
const inDeck = (param: string) => `(${param}::int IS NULL OR c.deck_id = ${param})`;

/** Words looked at to begin some by ear. The first few nearly always do, but of the last ones left to a reader who does
 * not know the most said words, one in a hundred has a sentence with everything else known. */
const LOOKED_FIRST = 20;
const LOOKED_AFTER = 100;
const MOST_LOOKED = 1_000;

/** Cards already in the reader's hands are told apart by word: two cards of one word never share a session. */
export const wordsOf = (have: readonly string[]): number[] =>
  have.flatMap((key) => parseStudyCardKey(key)?.wordId ?? []);

/** What a page asks for besides the cards it holds, by their words. */
interface Asked {
  taken: readonly number[];
  /** Today, tomorrow and its end, when the reviews of tomorrow come too. */
  days: [string, string, string] | null;
  /** Only the cards of one deck. */
  deck: number | null;
}

/** The cards waiting now that a page does not hold. */
interface DueLeft {
  learning: number;
  /** Reviews that today has room for, how many of them are of each deck, and what is left in the decks where not all of them
   * fit. While they catch up there is one room for all of them, under 0. */
  reviews: number;
  reviewsOf: ReadonlyMap<number | null, number>;
  rooms: ReadonlyMap<number | null, number>;
}

async function countDue(db: DataSource, userId: number, day: Day, { taken, days, deck }: Asked): Promise<DueLeft> {
  const { settings, by, waiting } = day;
  const rows: Array<{ deck: number | null; learning: number; reviews: number; held: number }> = await db.query(
    `SELECT deck_id AS deck, count(DISTINCT word_id) FILTER (WHERE NOT held AND state <> 2)::int AS learning,
            count(DISTINCT word_id) FILTER (WHERE NOT held AND state = 2)::int AS reviews,
            count(DISTINCT word_id) FILTER (WHERE held AND state = 2)::int AS held
       FROM (SELECT word_id, state, deck_id, word_id = ANY($2::int[]) AS held FROM "StudyCard" c
              WHERE user_id = $1
                AND (${reviewsNow('$3::timestamptz', '$4::timestamptz', '$5::timestamptz')}
                     OR state IN (1, 3) AND ${learningDue(settings)})
                AND ${inTurn('$6')} AND ${inDeck('$7')} AND ${comesUp(settings)}) card
      GROUP BY deck_id`,
    [userId, taken, ...(days ?? NO_DAYS), daysOf(settings)[0], deck],
  );
  const total = (of: 'learning' | 'reviews' | 'held') => rows.reduce((sum, row) => sum + row[of], 0);
  const learning = total('learning');
  if (settings.options.catchUp) {
    const room = Math.max(0, roomForReviews(settings, waiting.all, days !== null) - total('held'));
    return { learning, reviews: Math.min(total('reviews'), room), reviewsOf: new Map(), rooms: new Map([[0, room]]) };
  }
  let reviews = 0;
  const reviewsOf = new Map<number | null, number>();
  const rooms = new Map<number | null, number>();
  for (const { deck: id, reviews: wait, held } of rows) {
    const room = Math.max(0, roomForReviews(by.settingsOf(id), waiting.of(id), days !== null) - held);
    reviews += Math.min(wait, room);
    reviewsOf.set(id, Math.min(wait, room));
    if (room < wait) rooms.set(id, room);
  }
  return { learning, reviews, reviewsOf, rooms };
}

/** Cards to answer now, the first ones of each deck where not all of them fit in its day. */
async function dueSlots(
  db: DataSource,
  userId: number,
  day: Day,
  { taken, days, deck }: Asked,
  rooms: DueLeft['rooms'],
  limit: number,
): Promise<Slot[]> {
  const { settings, by } = day;
  const order = reviewOrder(by.settingsOf(deck));
  const today = daysOf(settings)[0];
  const cards = `"StudyCard" c
     WHERE c.user_id = $1 AND c.word_id <> ALL($2::int[])
       AND ${inTurn('$4')} AND ${inDeck('$5')} AND ${comesUp(settings)}`;
  const reviews = `${cards} AND ${reviewsNow('$6::timestamptz', '$7::timestamptz', '$8::timestamptz')}`;
  const args = [userId, taken, limit, today, deck];
  const roomForAll = rooms.get(0);
  const inRoom = rooms.size > 0 && roomForAll === undefined;
  const [learning, due]: [StudyCardRow[], StudyCardRow[]] = await Promise.all([
    db.query(
      `SELECT ${CARD_COLUMNS} FROM ${cards} AND c.state IN (1, 3) AND c.${learningDue(settings)}
        ORDER BY c.due_at LIMIT $3`,
      args,
    ),
    inRoom
      ? db.query(
          `SELECT ${CARD_COLUMNS} FROM (
             SELECT c.*, row_number() OVER (PARTITION BY c.deck_id ORDER BY ${order}) AS place FROM ${reviews}
           ) c LEFT JOIN unnest($9::int[], $10::int[]) AS r(deck, room) ON r.deck IS NOT DISTINCT FROM c.deck_id
            WHERE r.room IS NULL OR c.place <= r.room ORDER BY ${order} LIMIT $3`,
          [...args, ...(days ?? NO_DAYS), [...rooms.keys()], [...rooms.values()]],
        )
      : db.query(`SELECT ${CARD_COLUMNS} FROM ${reviews} ORDER BY ${order} LIMIT LEAST($3, $9::int)`, [
          ...args,
          ...(days ?? NO_DAYS),
          roomForAll ?? null,
        ]),
  ]);
  const seen = new Set<number>();
  return [...learning, ...due]
    .filter((row) => !seen.has(row.word_id) && seen.add(row.word_id))
    .slice(0, limit)
    .map(slotOf);
}

/** These words as cards to begin with. */
export async function newSlots(db: DataSource, words: readonly NewWord[]): Promise<Slot[]> {
  const readings = await resolveReadings(
    db,
    words.map(({ row, wordId }) => ({ wordId, reading: row?.reading })),
  );
  return words.flatMap(({ row, wordId, writing, ...from }, i) => {
    if (row) return slotOf(row);
    const reading = readings[i];
    return reading ? newSlot(studyCardKey(wordId, reading, writing ? 'writing' : 'reading'), wordId, from) : [];
  });
}

/** `limit` words to begin with by ear: the ones the reader asked for, then the ones they know best of those with a clear
 * scene. */
export async function slotsByEar(
  db: DataSource,
  context: SceneReader,
  settings: StudySettings,
  have: readonly string[],
  limit: number,
): Promise<Slot[]> {
  if (limit <= 0) return [];
  const userId = context.user.id;
  const [today] = daysOf(settings);
  const taken = wordsOf(have);
  const saved: StudyCardRow[] = await db.query(
    `SELECT ${CARD_COLUMNS} FROM "StudyCard" c
      WHERE c.user_id = $1 AND c.kind = 1 AND c.state = 0 AND c.due_at <= now()
        AND c.word_id <> ALL($2::int[]) AND ${inTurn('$4')} AND ${comesUp(settings)}
      ORDER BY c.created_at, c.id LIMIT $3`,
    [userId, taken, limit, today],
  );
  const slots = saved.map(slotOf);
  for (let looked = 0; slots.length < limit && looked < MOST_LOOKED; ) {
    const found = [...taken, ...slots.map((slot) => slot.wordId)];
    const words = await wordsForEar(db, userId, settings, today, looked === 0 ? LOOKED_FIRST : LOOKED_AFTER, found);
    if (words.length === 0) break;
    looked += words.length;
    // Another handful of sentences each day, for a word that had none that is clear.
    const scenes = await scenesForEar(db, context, words, todayOf(settings));
    for (const { wordId, reading, ...from } of words) {
      const scene = scenes.get(wordId);
      if (scene) slots.push(newSlot(studyCardKey(wordId, reading, 'listening'), wordId, { ...from, scene }));
    }
    noClearScene(
      userId,
      today,
      words.flatMap(({ wordId }) => (scenes.has(wordId) ? [] : [wordId])),
    );
  }
  return slots.slice(0, limit);
}

/** A scene to begin with by ear, for each of these words that has one: clear, and with no other unknowns for Smart Search readers. */
export async function scenesForEar(
  db: DataSource,
  context: SceneReader,
  words: ReadonlyArray<{ wordId: number; reading: string }>,
  seed = 0,
): Promise<Map<number, StudyScene>> {
  const read = await readingCards(
    db,
    context.user.id,
    words.map((word) => word.wordId),
  );
  const requests = words.map(
    ({ wordId, reading }): SceneRequest => ({
      key: studyCardKey(wordId, reading, 'listening'),
      wordId,
      seed: wordId + seed,
      byEar: 'only',
      lastRead: read.get(wordId)?.segmentId,
    }),
  );
  const scenes = await pickScenes(db, requests, context);
  return new Map(
    requests.flatMap(({ key, wordId }) => {
      const [scene] = scenes.get(key) ?? [];
      return scene ? [[wordId, scene] as const] : [];
    }),
  );
}

/** The dictionary side of these cards: the same entry the word card shows, under the card's own reading. */
async function describeStudyWords(
  db: DataSource,
  cards: ReadonlyArray<{ key: string }>,
  locale: 'en' | 'es',
): Promise<Map<string, DictionaryCandidate>> {
  if (!cards.length) return new Map();
  const parsed = cards.flatMap((card) => {
    const key = parseStudyCardKey(card.key);
    return key ? [{ ...key, key: card.key }] : [];
  });
  const ids = [...new Set(parsed.map((card) => card.wordId))];
  const [words, summaries] = await Promise.all([loadWordsById(db, ids), wordSummaries(db, ids, locale)]);
  const headwords = new Map(summaries.map((word) => [word.id, word.headword]));
  const readings = new Map(parsed.map((card) => [card.wordId, card.reading]));
  const query = (wordId: number) => ({
    lemma: headwords.get(wordId) ?? '',
    reading: readings.get(wordId),
    locale,
  });
  const described = await withPitchAudio(
    db,
    config.R2_BASE_URL,
    await describeWords(db, words, { lemma: '', locale }, (word) => query(word.id)),
  );
  const byId = new Map(described.map((word) => [Number(word.sourceId), word]));
  return new Map(
    parsed.flatMap((card) => {
      const word = byId.get(card.wordId);
      return word ? [[card.key, word] as const] : [];
    }),
  );
}

/** The words among these that share their written form with another one worth telling apart. */
async function writtenAlike(db: DataSource, words: Iterable<DictionaryCandidate>): Promise<Set<number>> {
  const written = [...words].map((word) => ({ id: Number(word.sourceId), text: word.headword }));
  if (!written.length) return new Set();
  const [rows, said] = await Promise.all([
    db.query(
      `SELECT o.id, f.word_id AS other
         FROM unnest($1::int[], $2::text[]) AS o(id, text)
         JOIN dict.form f ON f.text = o.text AND f.word_id <> o.id AND f.active AND NOT f.kana
         JOIN dict.word w ON w.id = f.word_id AND w.active AND w.source = 'jmdict'`,
      [written.map((word) => word.id), written.map((word) => word.text)],
    ) as Promise<Array<{ id: number; other: number }>>,
    sceneCounts(),
  ]);
  const saidOf = (id: number) => Math.max(0, ...countedAs(id).map((counted) => said.get(counted) ?? 0));
  return new Set(
    rows
      .filter(({ id, other }) => !countedAs(id).includes(other))
      .filter(({ id, other }) => saidOf(other) >= Math.max(3, saidOf(id) * 0.05))
      .map(({ id }) => id),
  );
}

/** The scenes these cards showed in their last reviews, latest first. */
export async function recentScenes(db: DataSource, cardIds: readonly string[]): Promise<Map<string, number[]>> {
  if (cardIds.length === 0) return new Map();
  const rows: Array<{ card_id: string; segments: number[] }> = await db.query(
    `SELECT c.id AS card_id, r.segments
       FROM unnest($1::bigint[]) AS c(id)
       CROSS JOIN LATERAL (
         SELECT array_agg(segment_id) AS segments FROM (
           SELECT segment_id FROM "StudyReview"
            WHERE card_id = c.id AND segment_id IS NOT NULL ORDER BY reviewed_at DESC LIMIT ${RECENT_SCENES}
         ) latest
       ) r
      WHERE r.segments IS NOT NULL`,
    [cardIds],
  );
  return new Map(rows.map((row) => [row.card_id, row.segments]));
}

/** What the card these words are read on has for the one by ear: the last scene it showed and what the reader wrote. */
async function readingCards(
  db: DataSource,
  userId: number,
  wordIds: readonly number[],
): Promise<Map<number, { segmentId?: number; meaning: string | null; note: string | null }>> {
  if (wordIds.length === 0) return new Map();
  const rows: Array<{ word_id: number; segment_id: number | null; meaning: string | null; note: string | null }> =
    await db.query(
      `SELECT DISTINCT ON (c.word_id) c.word_id, r.segment_id, c.meaning, c.note
         FROM "StudyCard" c LEFT JOIN "StudyReview" r ON r.card_id = c.id AND r.segment_id IS NOT NULL
        WHERE c.user_id = $1 AND c.word_id = ANY($2::int[]) AND c.kind = 0
        ORDER BY c.word_id, r.reviewed_at DESC NULLS LAST`,
      [userId, wordIds],
    );
  return new Map(
    rows.map(({ word_id, segment_id, meaning, note }) => [
      word_id,
      { segmentId: segment_id ?? undefined, meaning, note },
    ]),
  );
}

/** The cards, of these, whose last answer was a failure that brings help with the word. */
async function slippingCards(db: DataSource, slots: readonly Slot[], from: number): Promise<Set<string>> {
  const ids = slots.flatMap(({ row }) => (row && isSlipping(row.lapses, from) ? row.id : []));
  if (ids.length === 0) return new Set();
  const rows: Array<{ card_id: string }> = await db.query(
    `SELECT card_id FROM (
       SELECT DISTINCT ON (card_id) card_id, rating FROM "StudyReview"
        WHERE card_id = ANY($1::bigint[]) AND undone_at IS NULL ORDER BY card_id, reviewed_at DESC, client_id DESC
     ) last WHERE rating = ${RATING_FAILED}`,
    [ids],
  );
  return new Set(rows.map((row) => row.card_id));
}

/** Words learned here, or in the deck of their Anki, well enough to lean on in a sentence, before they count as known. */
async function familiarWords(db: DataSource, userId: number): Promise<Set<number>> {
  const rows: Array<{ word_id: number }> = await db.query(
    `SELECT word_id FROM "StudyCard" WHERE user_id = $1 AND kind < 2 AND state = 2 AND interval_days >= 3 AND removed_at IS NULL
      UNION SELECT word_id FROM "AnkiDeck" d JOIN "AnkiEntry" e ON e.deck_id = d.id
             WHERE d.user_id = $1 AND state = 2 AND interval_days >= 3 AND word_id IS NOT NULL`,
    [userId],
  );
  return new Set(rows.map((row) => row.word_id));
}

export const vocabularyOf = (db: DataSource, reader: StudyReader): Promise<CachedUserVocabulary> =>
  getCachedUserVocabulary(db, reader.id, reader.vocabularyRevision ?? 0);

export async function sceneReader(db: DataSource, reader: StudyReader) {
  const [vocabulary, familiar, settings, decks, shows, personalized] = await Promise.all([
    vocabularyOf(db, reader),
    familiarWords(db, reader.id),
    loadStudySettings(db, reader.id),
    loadDecks(db, reader.id),
    db.query(
      `SELECT media_id, active AND deck_id IS NOT NULL AND removed_at IS NULL AS current FROM "StudySource"
        WHERE user_id = $1 AND media_id IS NOT NULL`,
      [reader.id],
    ) as Promise<Array<{ media_id: number; current: boolean }>>,
    hasPlus(reader),
  ]);
  /** The shows that a deck learns from now. */
  const inDecks = new Set(shows.flatMap((show) => (show.current ? show.media_id : [])));
  return {
    user: reader,
    personalized,
    vocabulary,
    familiar,
    settings,
    by: byDeck(settings, decks),
    studied: new Set(shows.map((show) => show.media_id)),
    inDecks,
    ...(settings.options.scenes === 'mine' ? { own: inDecks } : {}),
  };
}

/** The scene a card must show, if any: a pinned one, the one it was saved from the first time, or, while it is being
 * learned, the one just seen, so a word is not re-learned from a different sentence minutes later. A reader who wants
 * always the same one keeps the last, or the one it was saved from. */
function fixedScene(slot: Slot, recent: readonly number[], { options }: StudySettings): number | null {
  if (slot.row?.pinned) return slot.segmentId;
  if (slot.schedule.reps === 0) return slot.segmentId;
  if (options.scenes === 'same') return recent[0] ?? slot.segmentId;
  return slot.schedule.state === 'review' ? null : (recent[0] ?? null);
}

/** Which of the cards of a day look at what their reader knows, for one without Plus: the first ones to ask. */
export function firstCards(count: number): () => boolean {
  let left = count;
  return () => left-- > 0;
}

/** How many of those are left today, after the cards that were answered and the ones that a page holds. */
export async function firstCardsLeft(
  db: DataSource,
  userId: number,
  settings: StudySettings,
  have: readonly string[] = [],
): Promise<number> {
  const rows: Array<Pick<StudyCardRow, 'word_id' | 'reading' | 'kind'>> = await db.query(
    `SELECT DISTINCT c.word_id, c.reading, c.kind FROM "StudyReview" r JOIN "StudyCard" c ON c.id = r.card_id
      WHERE r.user_id = $1 AND r.reviewed_at >= $2 AND r.undone_at IS NULL AND r.rating > 0 AND r.segment_id IS NOT NULL
      LIMIT ${FREE_DAILY_STUDY_SCENES}`,
    [userId, daysOf(settings)[0]],
  );
  return Math.max(0, FREE_DAILY_STUDY_SCENES - new Set([...rows.map(keyOfRow), ...have]).size);
}

/** The next cards of a session, complete: word, scene and schedule. `have` are the cards the page still holds, each with
 * its deck in `inDecks`; `more` is how many would come after these. `ahead` brings tomorrow's reviews forward. `deck`
 * leaves only the cards of one. */
export async function nextStudyCards(
  db: DataSource,
  reader: StudyReader,
  settings: StudySettings,
  options: {
    have: readonly string[];
    inDecks?: ReadonlyArray<number | null>;
    limit: number;
    locale: 'en' | 'es';
    ahead?: boolean;
    deck?: number | null;
  },
): Promise<{
  cards: StudySessionCard[];
  counts: StudyCounts;
  more: number;
  moreByKind: CardsLeft;
  /** Cards of today that are done, and the new words that wait for the reviews: with the ones left, all of the day. */
  done: number;
  newLater: number;
  /** What today still takes of each deck that counts its answers (`roomForAnswers`), and its reviews to come after these. */
  rooms: Record<number, { free: number; more: number }>;
  decks: Array<{ id: number; settings: DeckSettings }>;
  load: Array<[number, number]>;
}> {
  const { have, inDecks = [], limit, locale, ahead = false, deck = null } = options;
  const [decks, context, load] = await Promise.all([
    loadDecks(db, reader.id),
    sceneReader(db, reader),
    loadDayLoad(db, reader.id, settings, 120),
  ]);
  const day = await loadDay(db, reader.id, settings, decks);
  const asked: Asked = { taken: wordsOf(have), days: ahead ? daysOf(settings) : null, deck };
  const [held, left, supply] = await Promise.all([
    newHeld(db, reader.id, have, inDecks),
    countDue(db, reader.id, day, asked),
    loadSupply(db, reader, context.vocabulary, day, { have: asked.taken }),
  ]);
  const [due, words] = await Promise.all([
    dueSlots(db, reader.id, day, asked, left.rooms, limit),
    newWordsToday(supply, day, held.words, deck),
  ]);
  const newLater = await countNewLater(supply, day, held.words, deck);
  const dueLeft = left.learning + left.reviews;
  const counts = countsOf(day, words.length, deck);
  const newLeft = words.length;
  const earLeft = Math.max(0, counts.earLeft - held.byEar);
  const allNew = newLeft + earLeft;
  const { newPlace } = settings.options;
  /** New words among these cards: their share of what is left today, so they are spread through the session, or as many
   * as fit before the reviews or after them. */
  const share = Math.min(
    allNew,
    {
      mixed: Math.max(Math.ceil((limit * allNew) / Math.max(1, allNew + dueLeft)), limit - due.length),
      first: limit - countCards(due.map((slot) => slot.schedule)).learning,
      last: limit - due.length,
    }[newPlace],
  );
  const wantedByEar = Math.min(earLeft, Math.ceil((share * earLeft) / Math.max(1, allNew)));
  const wanted = Math.min(newLeft, share - wantedByEar);
  // Two readings of a word are two cards, which never share a session.
  const inHand = new Set(due.map((slot) => slot.wordId));
  const fresh = await newSlots(
    db,
    words.slice(0, wanted).filter(({ wordId }) => !inHand.has(wordId)),
  );
  const taken = [...have, ...due.map((slot) => slot.key), ...fresh.map((slot) => slot.key)];
  const byEar = await slotsByEar(db, context, settings, taken, wantedByEar);
  const reviews = due.slice(0, Math.max(0, limit - fresh.length - byEar.length));
  const isFirst = context.personalized ? undefined : firstCards(await firstCardsLeft(db, reader.id, settings, have));

  // Fewer than asked for means there are no more.
  const newAfter = fresh.length < wanted ? 0 : newLeft - fresh.length;
  const earAfter = byEar.length < wantedByEar ? 0 : earLeft - byEar.length;
  const dueAfter = Math.max(0, dueLeft - reviews.length);
  const learningNow = reviews.filter((slot) => slot.schedule.state !== 'review').length;
  const learningAfter = Math.min(dueAfter, Math.max(0, left.learning - learningNow));
  const reviewsAfter = (deckId: number) =>
    (left.reviewsOf.get(deckId) ?? 0) -
    reviews.filter((slot) => slot.deckId === deckId && slot.schedule.state === 'review').length;
  return {
    cards: await completeCards(db, dealCards(reviews, [...fresh, ...byEar], newPlace), context, locale, { isFirst }),
    counts: { ...counts, earLeft },
    more: dueAfter + newAfter + earAfter,
    moreByKind: { fresh: newAfter + earAfter, learning: learningAfter, reviews: dueAfter - learningAfter },
    // Tomorrow's cards are no part of today.
    done: ahead ? 0 : (deck === null ? day.waiting.all : day.waiting.of(deck)).finished,
    newLater,
    rooms: Object.fromEntries(
      Object.entries(roomsForAnswers(day, ahead)).map(([id, free]) => [id, { free, more: reviewsAfter(Number(id)) }]),
    ),
    decks: ownSettings(day.decks),
    load: [...load],
  };
}

/** The new words that a page holds without an answer, which are part of what today takes: the ones of each deck, and the
 * ones by ear. */
async function newHeld(
  db: DataSource,
  userId: number,
  have: readonly string[],
  inDecks: ReadonlyArray<number | null>,
): Promise<{ words: Map<number | null, number>; byEar: number }> {
  const cards = await loadCardsByKey(db, userId, have);
  const words = new Map<number | null, number>();
  let byEar = 0;
  for (const [i, key] of have.entries()) {
    const card = cards.get(key);
    const isThere = card && !card.free;
    if (isThere && card.state !== 0) continue;
    if (parseStudyCardKey(key)?.kind === 'listening') byEar += 1;
    else {
      const deck = isThere ? card.deck_id : (inDecks[i] ?? null);
      words.set(deck, (words.get(deck) ?? 0) + 1);
    }
  }
  return { words, byEar };
}

/** The scene a card keeps, or the last one it showed: what to look at it with outside a session. */
const lastScene = (slot: Slot, recent: readonly number[]): number | null =>
  slot.row?.pinned ? slot.segmentId : (recent[0] ?? slot.segmentId);

/** These cards as they look outside a session. */
export async function describeStudyCards(
  db: DataSource,
  reader: StudyReader,
  rows: readonly StudyCardRow[],
  locale: 'en' | 'es',
): Promise<StudySessionCard[]> {
  return completeCards(db, rows.map(slotOf), await sceneReader(db, reader), locale, { sceneFor: lastScene });
}

/** 食べる, for a reader who has no words here yet. */
const SAMPLE_WORD = { wordId: 1358280, reading: 'たべる' };

/** One card to try a design on: the last one the reader answered, or else the next word they would meet. */
export async function sampleStudyCard(
  db: DataSource,
  reader: StudyReader,
  locale: 'en' | 'es',
): Promise<StudySessionCard | null> {
  const context = await sceneReader(db, reader);
  const answered: StudyCardRow[] = await db.query(
    `SELECT ${CARD_COLUMNS} FROM "StudyCard" c
      WHERE c.user_id = $1 AND c.removed_at IS NULL AND c.last_review_at IS NOT NULL
      ORDER BY c.last_review_at DESC, c.id DESC LIMIT 5`,
    [reader.id],
  );
  const withScene = async (slots: readonly Slot[]) =>
    (await completeCards(db, slots, context, locale, { sceneFor: lastScene })).find(
      (card) => !card.kanji && (card.scene || card.own?.sentence),
    ) ?? null;
  const seen = await withScene(answered.map(slotOf));
  if (seen) return seen;
  const day = await loadDay(db, reader.id, context.settings, await loadDecks(db, reader.id));
  const next = await newWordsToday(await loadSupply(db, reader, context.vocabulary, day), day);
  return withScene([
    ...(await newSlots(db, next.slice(0, 4))),
    newSlot(studyCardKey(SAMPLE_WORD.wordId, SAMPLE_WORD.reading), SAMPLE_WORD.wordId),
  ]);
}

export async function completeCards(
  db: DataSource,
  slots: readonly Slot[],
  context: Awaited<ReturnType<typeof sceneReader>>,
  locale: 'en' | 'es',
  {
    sceneFor = fixedScene,
    within,
    isFirst,
  }: {
    sceneFor?: (slot: Slot, recent: readonly number[], settings: StudySettings) => number | null;
    /** The episode the reader has just watched: each word comes by ear, with a line from there. One without a line that
     * serves comes as on any other day. */
    within?: { mediaId: number; episode: number };
    /** Without Plus, whether this one is among the first cards of its day. Asked once for each card whose scene is
     * picked, in their order. */
    isFirst?: (key: string) => boolean;
  } = {},
): Promise<StudySessionCard[]> {
  if (slots.length === 0) return [];
  const { settings, by } = context;
  const cardSettings = new Map(slots.map((slot) => [slot.key, by.settingsOf(slot.deckId)]));
  const first = new Set<string>();
  /** Each deck may want its scenes from other places, and without Plus only some cards look at what their reader knows. */
  async function scenesOf(asked: readonly SceneRequest[], only?: typeof within): Promise<Map<string, StudyScene[]>> {
    const isMine = ({ key }: SceneRequest) => cardSettings.get(key)?.options.scenes === 'mine';
    const isPersonal = ({ key }: SceneRequest) =>
      (context.personalized || first.has(key)) && cardSettings.get(key)?.options.scenes !== 'new';
    const { own: _own, ...reader } = context;
    const pick = (mine: boolean, personalized: boolean) => {
      const some = asked.filter((request) => isMine(request) === mine && isPersonal(request) === personalized);
      const from = mine ? { own: context.inDecks } : {};
      return some.length > 0 ? pickScenes(db, some, { ...reader, ...from, personalized }, only) : [];
    };
    const found = await Promise.all([pick(true, false), pick(true, true), pick(false, false), pick(false, true)]);
    return new Map(found.flatMap((scenes) => [...scenes]));
  }
  const isByEar = (key: string) => parseStudyCardKey(key)?.kind === 'listening';
  const [own, recent, read] = await Promise.all([
    // The words of an episode come with a line from there.
    loadOwn(
      db,
      context.user.id,
      slots.flatMap((slot) => (slot.row && !within ? slot.row.id : [])),
    ),
    recentScenes(
      db,
      slots.flatMap((slot) => slot.row?.id ?? []),
    ),
    readingCards(
      db,
      context.user.id,
      slots.filter((slot) => isByEar(slot.key)).map((slot) => slot.wordId),
    ),
  ]);
  const ownOf = (slot: Slot): OwnRow | undefined => own.get(slot.row?.id ?? '');
  /** The ones that show what they had, and need no scene. */
  const shown = slots.flatMap((slot) => {
    const row = ownOf(slot);
    return row?.shown && hasOwnScene(row) ? [{ slot, row }] : [];
  });
  const isOwn = new Set(shown.map(({ slot }) => slot.key));
  const requests = slots.flatMap((slot): SceneRequest[] => {
    // A kana is asked for on its own: any line of any show has it.
    if (slot.scene || isOwn.has(slot.key) || isKanaTarget(slot.wordId)) return [];
    const seen = recent.get(slot.row?.id ?? '') ?? [];
    const made = ownOf(slot);
    return [
      {
        key: slot.key,
        wordId: slot.wordId,
        segmentId: within
          ? null
          : ((made?.shown ? made.segment_id : null) ?? sceneFor(slot, seen, by.settingsOf(slot.deckId))),
        recent: seen,
        seed: slot.wordId + slot.schedule.reps * 7919,
        days: slot.schedule.state === 'review' ? slot.schedule.intervalDays : 0,
        ...(isByEar(slot.key) ? { byEar: 'rather', lastRead: read.get(slot.wordId)?.segmentId } : {}),
      },
    ];
  });
  for (const { key, segmentId } of requests) if (segmentId === null && isFirst?.(key)) first.add(key);
  const learning = slots.flatMap(({ row }) => (row && (row.state === 1 || row.state === 3) ? row.id : []));
  const now = Date.now();
  const [words, scenes, slipping, failures] = await Promise.all([
    describeStudyWords(
      db,
      slots.filter((s) => s.wordId > 0),
      locale,
    ),
    scenesOf(requests, within),
    slippingCards(db, slots, settings.options.slipAt),
    // A word failed today is still being learned.
    loadFailures(db, settings, learning, now),
  ]);
  const heard = within && new Set(scenes.keys());
  // A scene that is gone (deleted, reported) or now hidden is replaced by another one.
  const missing = requests.filter((request) => (request.segmentId || within) && !scenes.has(request.key));
  if (missing.length > 0) {
    const others = await scenesOf(missing.map((request) => ({ ...request, segmentId: null })));
    for (const [key, list] of others) scenes.set(key, list);
  }
  const [alike, kanjis] = await Promise.all([
    writtenAlike(db, words.values()),
    exercises(db, slots, words, locale, scenes),
  ]);
  const scenesOfTheirs = await describeOwn(
    context.user.id,
    shown.flatMap(({ slot, row }) => {
      const word = words.get(slot.key);
      return word ? [{ row, key: slot.key, headword: word.headword }] : [];
    }),
  );
  return slots.flatMap((slot): StudySessionCard[] => {
    const kanji = kanjis.get(slot.key);
    const word = kanji && slot.wordId < 0 ? { id: slot.key, headword: kanji.character } : words.get(slot.key);
    if (!word) return [];
    return [
      {
        key: slot.key,
        deck: slot.deckId,
        source: slot.sourceId,
        schedule: slot.schedule,
        word,
        ...(kanji && { kanji }),
        scene: slot.scene ?? scenes.get(slot.key)?.[0] ?? null,
        own: scenesOfTheirs.get(slot.row?.id ?? '') ?? null,
        wordSound: ownAddress(context.user.id, ownOf(slot)?.word_sound),
        byEar: heard ? heard.has(slot.key) : isByEar(slot.key),
        ambiguous: alike.has(slot.wordId),
        slipping: !kanji && slipping.has(slot.row?.id ?? ''),
        failed: failures.of(slot.row?.id ?? '', now),
        pinned: slot.row?.pinned ?? false,
        // What they wrote for a word is on both of its cards, unless the one by ear has its own.
        meaning: slot.row?.meaning ?? read.get(slot.wordId)?.meaning ?? null,
        note: slot.row?.note ?? read.get(slot.wordId)?.note ?? null,
      },
    ];
  });
}
