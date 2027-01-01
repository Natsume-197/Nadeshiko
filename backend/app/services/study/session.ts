import type { DataSource } from 'typeorm';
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
  isNoteTarget,
  type StudySchedule,
} from '@brigadasos/nadeshiko-shared/study';
import { exercises } from './kanji';
import type { DeckSettings, KanjiExercise, StudyCounts, StudyLook } from '@brigadasos/nadeshiko-shared/studyApi';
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
import { isFrom, pickScenes, RECENT_SCENES, type SceneRequest, sceneTitles, type StudyScene } from './scenes';
import { loadLooks } from './own/looks';
import { describeOwn, hasOwnScene, loadOwn, ownAddress, type OwnRow, type OwnScene } from './own/scenes';
import { loadStudySettings, todayOf, type StudySettings } from './settings';
import { byDeck, loadDecks, ownSettings } from './decks';
import { loadSupply, type NewWord, newWordsLater, newWordsToday, wordsInReserve } from './newWords';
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
  /** How it looked in Anki, when it looks so here too. One of no word always does: it has nothing else. */
  look: StudyLook | null;
  /** Address of the sound of the word that it had there. */
  wordSound: string | null;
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
}

/** A word that has no card yet. */
export const newSlot = (
  key: string,
  wordId: number,
  from: Partial<Pick<Slot, 'segmentId' | 'sourceId' | 'deckId'>> = {},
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

/** Cards already in the reader's hands are told apart by word: two cards of one word never share a session. */
export const wordsOf = (have: readonly string[]): number[] =>
  have.flatMap((key) => parseStudyCardKey(key)?.wordId ?? []);

/** What a page asks for besides the cards it holds, by their words. */
interface Asked {
  held: readonly number[];
  /** Words that it has too and take nothing of today. */
  apart: readonly number[];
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

async function countDue(db: DataSource, userId: number, day: Day, asked: Asked): Promise<DueLeft> {
  const { held: words, apart, days, deck } = asked;
  const { settings, by, waiting } = day;
  const rows: Array<{ deck: number | null; learning: number; reviews: number; held: number }> = await db.query(
    `SELECT deck_id AS deck, count(DISTINCT word_id) FILTER (WHERE NOT held AND state <> 2)::int AS learning,
            count(DISTINCT word_id) FILTER (WHERE NOT held AND state = 2)::int AS reviews,
            count(DISTINCT word_id) FILTER (WHERE held AND state = 2)::int AS held
       FROM (SELECT word_id, state, deck_id, word_id = ANY($2::int[]) AS held FROM "StudyCard" c
              WHERE user_id = $1
                AND (${reviewsNow('$3::timestamptz', '$4::timestamptz', '$5::timestamptz')}
                     OR state IN (1, 3) AND ${learningDue(settings)})
                AND ${inDeck('$6')} AND word_id <> ALL($7::int[]) AND ${comesUp(settings)}) card
      GROUP BY deck_id`,
    [userId, words, ...(days ?? NO_DAYS), deck, apart],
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
  { held, apart, days, deck }: Asked,
  rooms: DueLeft['rooms'],
  limit: number,
): Promise<Slot[]> {
  const { settings, by } = day;
  const order = reviewOrder(by.settingsOf(deck));
  const cards = `"StudyCard" c
     WHERE c.user_id = $1 AND c.word_id <> ALL($2::int[]) AND ${inDeck('$4')} AND ${comesUp(settings)}`;
  const reviews = `${cards} AND ${reviewsNow('$5::timestamptz', '$6::timestamptz', '$7::timestamptz')}`;
  const args = [userId, [...held, ...apart], limit, deck];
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
           ) c LEFT JOIN unnest($8::int[], $9::int[]) AS r(deck, room) ON r.deck IS NOT DISTINCT FROM c.deck_id
            WHERE r.room IS NULL OR c.place <= r.room ORDER BY ${order} LIMIT $3`,
          [...args, ...(days ?? NO_DAYS), [...rooms.keys()], [...rooms.values()]],
        )
      : db.query(`SELECT ${CARD_COLUMNS} FROM ${reviews} ORDER BY ${order} LIMIT LEAST($3, $8::int)`, [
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
    `SELECT word_id FROM "StudyCard" WHERE user_id = $1 AND kind = 0 AND state = 2 AND interval_days >= 3 AND removed_at IS NULL
      UNION SELECT word_id FROM "AnkiDeck" d JOIN "AnkiEntry" e ON e.deck_id = d.id
             WHERE d.user_id = $1 AND state = 2 AND interval_days >= 3 AND word_id IS NOT NULL`,
    [userId],
  );
  return new Set(rows.map((row) => row.word_id));
}

export const vocabularyOf = (db: DataSource, reader: StudyReader): Promise<CachedUserVocabulary> =>
  getCachedUserVocabulary(db, reader.id, reader.vocabularyRevision ?? 0);

export async function sceneReader(db: DataSource, reader: StudyReader) {
  const [vocabulary, familiar, settings, decks, shows] = await Promise.all([
    vocabularyOf(db, reader),
    familiarWords(db, reader.id),
    loadStudySettings(db, reader.id),
    loadDecks(db, reader.id),
    db.query(`SELECT media_id FROM "StudySource" WHERE user_id = $1 AND media_id IS NOT NULL`, [reader.id]) as Promise<
      Array<{ media_id: number }>
    >,
  ]);
  return {
    user: reader,
    /** Its scenes are picked by what they know. */
    personalized: true,
    vocabulary,
    familiar,
    settings,
    by: byDeck(settings, decks),
    /** The decks whose cards show our design, also the ones that came with another. */
    withOurs: new Set<number | null>(decks.flatMap(({ id, own }) => (own.asInAnki === false ? id : []))),
    studied: new Set(shows.map((show) => show.media_id)),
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

/** The next cards of a session, complete: word, scene and schedule. `have` are the cards the page still holds, each with
 * its deck in `inDecks`; `more` is how many would come after these. `ahead` brings tomorrow's reviews forward. `deck`
 * leaves only the cards of one.
 *
 * A page also has the ones that it may need before it can ask for them: `reserve` new words beyond the ones of today, for
 * the places of those that go without an answer and, with the last of the reviews, `soon` of the ones that wait for them.
 * `apart` are the cards that it has and take no place of today: in reserve, or put away and still to be saved. */
export async function nextStudyCards(
  db: DataSource,
  reader: StudyReader,
  settings: StudySettings,
  options: {
    have: readonly string[];
    inDecks?: ReadonlyArray<number | null>;
    apart?: readonly string[];
    limit: number;
    reserve?: number;
    soon?: number;
    locale: 'en' | 'es';
    ahead?: boolean;
    deck?: number | null;
  },
): Promise<{
  cards: StudySessionCard[];
  reserve: StudySessionCard[];
  soon: StudySessionCard[];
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
  const { have, inDecks = [], apart = [], limit, reserve = 0, soon = 0, locale, ahead = false, deck = null } = options;
  const [decks, context, load] = await Promise.all([
    loadDecks(db, reader.id),
    sceneReader(db, reader),
    loadDayLoad(db, reader.id, settings, 120),
  ]);
  const day = await loadDay(db, reader.id, settings, decks);
  const asked: Asked = { held: wordsOf(have), apart: wordsOf(apart), days: ahead ? daysOf(settings) : null, deck };
  const [held, left, supply] = await Promise.all([
    newHeld(db, reader.id, have, inDecks),
    countDue(db, reader.id, day, asked),
    loadSupply(db, reader, context.vocabulary, day, { have: [...asked.held, ...asked.apart], more: reserve }),
  ]);
  const [due, words] = await Promise.all([
    dueSlots(db, reader.id, day, asked, left.rooms, limit),
    newWordsToday(supply, day, held, deck),
  ]);
  const later = await newWordsLater(supply, day, held, deck, words.length);
  const dueLeft = left.learning + left.reviews;
  const newLeft = words.length;
  const { newPlace } = settings.options;
  /** New words among these cards: their share of what is left today, so they are spread through the session, or as many
   * as fit before the reviews or after them. */
  const wanted = Math.min(
    newLeft,
    {
      mixed: Math.max(Math.ceil((limit * newLeft) / Math.max(1, newLeft + dueLeft)), limit - due.length),
      first: limit - countCards(due.map((slot) => slot.schedule)).learning,
      last: limit - due.length,
    }[newPlace],
  );
  // Two readings of a word are two cards, which never share a session.
  const inHand = new Set(due.map((slot) => slot.wordId));
  const isFree = ({ wordId }: NewWord) => !inHand.has(wordId);
  const fresh = await newSlots(db, words.slice(0, wanted).filter(isFree));
  const reviews = due.slice(0, Math.max(0, limit - fresh.length));

  // Fewer than asked for means there are no more.
  const newAfter = fresh.length < wanted ? 0 : newLeft - fresh.length;
  const dueAfter = Math.max(0, dueLeft - reviews.length);
  const learningNow = reviews.filter((slot) => slot.schedule.state !== 'review').length;
  const learningAfter = Math.min(dueAfter, Math.max(0, left.learning - learningNow));
  const reviewsAfter = (deckId: number) =>
    (left.reviewsOf.get(deckId) ?? 0) -
    reviews.filter((slot) => slot.deckId === deckId && slot.schedule.state === 'review').length;
  const more = dueAfter + newAfter;

  const opening = more === 0 ? later.slice(0, soon).filter(isFree) : [];
  const beginsIn = new Set([...held.keys(), ...[...words, ...opening].map(({ deckId }) => deckId)]);
  const spare = await wordsInReserve(db, reader.id, supply, day, beginsIn, reserve);
  const dealt = dealCards(reviews, fresh, newPlace);
  const [inReserve, first] = await Promise.all([newSlots(db, spare), newSlots(db, opening)]);
  const complete = await completeCards(db, [...dealt, ...inReserve, ...first], context, locale);
  const byKey = new Map(complete.map((card) => [card.key, card]));
  const cardsOf = (slots: readonly Slot[]) => slots.flatMap(({ key }) => byKey.get(key) ?? []);
  return {
    cards: cardsOf(dealt),
    reserve: cardsOf(inReserve),
    soon: cardsOf(first),
    counts: countsOf(day, newLeft, deck),
    more,
    moreByKind: { fresh: newAfter, learning: learningAfter, reviews: dueAfter - learningAfter },
    // Tomorrow's cards are no part of today.
    done: ahead ? 0 : (deck === null ? day.waiting.all : day.waiting.of(deck)).finished,
    newLater: later.length,
    rooms: Object.fromEntries(
      Object.entries(roomsForAnswers(day, ahead)).map(([id, free]) => [id, { free, more: reviewsAfter(Number(id)) }]),
    ),
    decks: ownSettings(day.decks),
    load: [...load],
  };
}

/** The new words that a page holds without an answer, which are part of what today takes of each deck. */
async function newHeld(
  db: DataSource,
  userId: number,
  have: readonly string[],
  inDecks: ReadonlyArray<number | null>,
): Promise<Map<number | null, number>> {
  const cards = await loadCardsByKey(db, userId, have);
  const words = new Map<number | null, number>();
  for (const [i, key] of have.entries()) {
    const card = cards.get(key);
    const isThere = card && !card.free;
    if (isThere && card.state !== 0) continue;
    const deck = isThere ? card.deck_id : (inDecks[i] ?? null);
    words.set(deck, (words.get(deck) ?? 0) + 1);
  }
  return words;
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
  withLooks = true,
): Promise<StudySessionCard[]> {
  return completeCards(db, rows.map(slotOf), await sceneReader(db, reader), locale, { sceneFor: lastScene, withLooks });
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
      WHERE c.user_id = $1 AND c.word_id > 0 AND c.removed_at IS NULL AND c.last_review_at IS NOT NULL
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
    withLooks = true,
  }: {
    sceneFor?: (slot: Slot, recent: readonly number[], settings: StudySettings) => number | null;
    /** False for who can only show our design, and none of no word. */
    withLooks?: boolean;
  } = {},
): Promise<StudySessionCard[]> {
  if (slots.length === 0) return [];
  const { settings, by } = context;
  const cardSettings = new Map(slots.map((slot) => [slot.key, by.settingsOf(slot.deckId)]));
  /** A deck may not want its scenes picked by what its reader knows. */
  async function scenesOf(asked: readonly SceneRequest[]): Promise<Map<string, StudyScene[]>> {
    const isPersonal = ({ key }: SceneRequest) => cardSettings.get(key)?.options.scenes !== 'new';
    const pick = (personalized: boolean) => {
      const some = asked.filter((request) => isPersonal(request) === personalized);
      return some.length > 0 ? pickScenes(db, some, { ...context, personalized }) : [];
    };
    const found = await Promise.all([pick(false), pick(true)]);
    return new Map(found.flatMap((scenes) => [...scenes]));
  }
  const hasItsLook = ({ wordId, deckId }: Slot) => withLooks && (isNoteTarget(wordId) || !context.withOurs.has(deckId));
  const [looks, own, recent, titles] = await Promise.all([
    loadLooks(
      db,
      slots.flatMap((slot) => (slot.row && hasItsLook(slot) ? slot.row.id : [])),
    ),
    loadOwn(
      db,
      context.user.id,
      slots.flatMap((slot) => slot.row?.id ?? []),
    ),
    recentScenes(
      db,
      slots.flatMap((slot) => slot.row?.id ?? []),
    ),
    sceneTitles(
      db,
      context.user.id,
      slots.map((slot) => slot.sourceId),
    ),
  ]);
  const ownOf = (slot: Slot): OwnRow | undefined => own.get(slot.row?.id ?? '');
  /** The ones that show what they had, and need no scene. */
  const shown = slots.flatMap((slot) => {
    const row = ownOf(slot);
    return row?.shown && hasOwnScene(row) ? [{ slot, row }] : [];
  });
  const isOwn = new Set(shown.map(({ slot }) => slot.key));
  const automatic = new Set<string>();
  const requests = slots.flatMap((slot): SceneRequest[] => {
    // A kana is asked for on its own: any line of any show has it. And no line says a card of no word.
    if (isOwn.has(slot.key) || isKanaTarget(slot.wordId) || isNoteTarget(slot.wordId)) return [];
    const seen = recent.get(slot.row?.id ?? '') ?? [];
    const made = ownOf(slot);
    if (!slot.row?.pinned && !made?.shown && slot.row?.added_from !== 'scene' && slot.wordId > 0)
      automatic.add(slot.key);
    return [
      {
        key: slot.key,
        wordId: slot.wordId,
        segmentId: (made?.shown ? made.segment_id : null) ?? sceneFor(slot, seen, by.settingsOf(slot.deckId)),
        recent: seen,
        seed: slot.wordId + slot.schedule.reps * 7919,
        days: slot.schedule.state === 'review' ? slot.schedule.intervalDays : 0,
        title: titles.get(slot.sourceId ?? 0),
      },
    ];
  });
  /** A word failed today is still being learned, unless it was started over. */
  const failable = slots.flatMap(({ row }) => (row && row.state !== 2 ? row.id : []));
  const now = Date.now();
  const [words, scenes, slipping, failures] = await Promise.all([
    describeStudyWords(
      db,
      slots.filter((s) => s.wordId > 0),
      locale,
    ),
    scenesOf(requests),
    slippingCards(db, slots, settings.options.slipAt),
    loadFailures(db, settings, failable, now),
  ]);
  // Replace a stale automatic example only in this response. Never rewrite the card or review log.
  for (const request of requests) {
    if (request.segmentId && automatic.has(request.key) && scenes.get(request.key)?.[0]?.wordTokens.length === 0)
      scenes.delete(request.key);
  }
  // The last scene of a card may be from before its source said where they come from.
  const elsewhere = requests.filter(({ key, segmentId, title }) => {
    const scene = scenes.get(key)?.[0];
    return segmentId && title && scene && automatic.has(key) && !isFrom(title, scene);
  });
  if (elsewhere.length > 0) {
    const others = await scenesOf(elsewhere.map((request) => ({ ...request, segmentId: null })));
    for (const { key, title } of elsewhere) {
      const [other] = others.get(key) ?? [];
      if (title && other && isFrom(title, other)) scenes.set(key, [other]);
      // Without one of its title it keeps the one it had. Of a title it leaves out it shows none.
      else if (title?.scenes === 'not') scenes.delete(key);
    }
  }
  // A scene that is gone (deleted, reported) or now hidden is replaced by another one.
  const missing = requests.filter((request) => request.segmentId && !scenes.has(request.key));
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
  /** What a card asks for: a word, a character or what its note says first. */
  const askedOn = ({ key, wordId, row }: Slot): StudySessionCard['word'] | undefined => {
    if (wordId > 0) return words.get(key);
    const headword = isNoteTarget(wordId) ? looks.get(row?.id ?? '')?.title : kanjis.get(key)?.character;
    return headword === undefined ? undefined : { id: key, headword };
  };
  return slots.flatMap((slot): StudySessionCard[] => {
    const kanji = kanjis.get(slot.key);
    const word = askedOn(slot);
    if (!word) return [];
    return [
      {
        key: slot.key,
        deck: slot.deckId,
        source: slot.sourceId,
        schedule: slot.schedule,
        word,
        ...(kanji && { kanji }),
        scene: scenes.get(slot.key)?.[0] ?? null,
        own: scenesOfTheirs.get(slot.row?.id ?? '') ?? null,
        look: looks.get(slot.row?.id ?? '')?.look ?? null,
        wordSound: ownAddress(context.user.id, ownOf(slot)?.word_sound),
        ambiguous: alike.has(slot.wordId),
        slipping: !kanji && slipping.has(slot.row?.id ?? ''),
        failed: failures.of(slot.row?.id ?? '', now),
        pinned: slot.row?.pinned ?? false,
        meaning: slot.row?.meaning ?? null,
        note: slot.row?.note ?? null,
      },
    ];
  });
}
