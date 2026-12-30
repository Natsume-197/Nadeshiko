import type { DataSource } from 'typeorm';
import { isNoteTarget } from '@brigadasos/nadeshiko-shared/study';
import type { DeckSettings } from '@brigadasos/nadeshiko-shared/studyApi';
import { CARD_COLUMNS, comesUp, kindCode, loadDayLoad, type StudyCardRow } from './cards';
import { loadDecks, ownSettings } from './decks';
import { inTurn } from './listening';
import { inOrder, loadSupply, type NewWord, newWordsOn, newWordsToday } from './newWords';
import {
  completeCards,
  newSlots,
  reviewOrder,
  sceneReader,
  slotOf,
  type StudyReader,
  type StudySessionCard,
} from './session';
import { todayOf, type StudySettings, startOfDay } from './settings';
import { type Day, isStopped, loadDay, mostReviews, reviewsToday, roomForAnswers, roomForReviews } from './waiting';

/**
 * The cards of the next days, whole, for a device that may have no connection when their time comes. It deals them out
 * by itself, with what each day has room for, and its answers arrive here later.
 */

/** Study days a device goes on by itself, today included, and the most cards it keeps for them. */
const AHEAD_DAYS = 3;
export const AHEAD_CARDS = 200;
/** New words take no more of those than this, however many the reader wants a day. */
const AHEAD_NEW = 90;
/** Cards completed together: each one means a search for its scene. */
const PIECE = 40;

/** The place in `AheadDay.rooms` of the reviews of all the decks together. */
const ALL_DECKS = 0;

export interface AheadDay {
  day: number;
  /** Reviews it has room for in each deck, or answers when each one counts: see `countsEachAnswer`. A deck that is not
   * here takes all that wait. While they catch up there is one room for all of them, under 0. */
  rooms: Record<number, number>;
  /** New words that each deck brings. */
  fresh: Record<number, number>;
}

export interface AheadCard extends StudySessionCard {
  /** The study day it can be shown from. */
  day: number;
}

export interface StudyAhead {
  days: AheadDay[];
  /** Reviews first, in the order they would be asked. */
  cards: AheadCard[];
  /** The decks that decide something for themselves. */
  decks: Array<{ id: number; settings: DeckSettings }>;
  /** Cards of today that are done, by deck. */
  done: Record<number, number>;
  /** Reviews already on each study day, to give the next dates as here. */
  load: Array<[number, number]>;
}

type ComingRow = StudyCardRow & { n: number; due: number; reviews: number };

/** Everything that comes up in these days, the soonest first, with how many cards its deck has on its day, and how many of
 * them are reviews. A card by ear whose word is read today is for tomorrow; from then on the device tells by itself. Those of
 * no word take the places that are left: what draws them needs a connection, so they are only counted. */
async function comingCards(db: DataSource, userId: number, settings: StudySettings): Promise<ComingRow[]> {
  const today = todayOf(settings);
  const starts = Array.from({ length: AHEAD_DAYS + 1 }, (_, n) => startOfDay(settings, today + n));
  return db.query(
    `SELECT c.*, count(*) OVER own::int AS due, count(*) FILTER (WHERE c.state = 2) OVER own::int AS reviews FROM (
       SELECT ${CARD_COLUMNS},
              greatest(width_bucket(c.due_at, $2::timestamptz[]) - 1, (NOT ${inTurn('$4')})::int) AS n
         FROM "StudyCard" c
        WHERE c.user_id = $1 AND c.state <> 0 AND c.due_at < $3 AND ${comesUp(settings)}
     ) c WINDOW own AS (PARTITION BY n, deck_id)
      ORDER BY c.kind = ${kindCode('card')}, c.n, c.state = 2, ${reviewOrder(settings)} LIMIT ${AHEAD_CARDS}`,
    [userId, starts, starts.at(-1), starts[0]],
  );
}

/** The reviews that each deck has room for on the first of these days, or on another one. */
function roomsOn({ settings, decks, by, waiting }: Day, isToday: boolean): AheadDay['rooms'] {
  const roomOf = (own: StudySettings, done: Parameters<typeof roomForReviews>[1]) =>
    mostReviews(own) === null ? null : (roomForAnswers(own, done) ?? roomForReviews(own, done, false));
  const rooms: AheadDay['rooms'] = {};
  const add = (place: number, room: number | null) => {
    if (room !== null) rooms[place] = room;
  };
  if (settings.options.catchUp) add(ALL_DECKS, roomOf(settings, isToday ? waiting.all : null));
  else for (const { id } of decks) add(id, roomOf(by.settingsOf(id), isToday ? waiting.of(id) : null));
  return rooms;
}

/** The decks whose reviews stop their new words on each of these days, today aside. What does not fit in a day is for the
 * one after it. */
function stoppedOn(day: Day, coming: readonly ComingRow[]): Array<ReadonlySet<number | null>> {
  const today = reviewsToday(day);
  const left = new Map(inOrder(day.decks).map((id) => [id, day.waiting.of(id).reviews - today.of(id)]));
  return Array.from({ length: AHEAD_DAYS }, (_, n) => {
    const stopped = new Set<number | null>();
    if (n === 0) return stopped;
    for (const [deckId, before] of left) {
      const own = day.by.settingsOf(deckId);
      const { due, reviews: its } = coming.find((row) => row.n === n && row.deck_id === deckId) ?? {
        due: 0,
        reviews: 0,
      };
      const reviews = before + its;
      const canWait = Math.max(0, reviews - roomForReviews(own, null, false));
      if (isStopped(own, { learning: due - its, reviews, canWait })) stopped.add(deckId);
      left.set(deckId, canWait);
    }
    return stopped;
  });
}

function countByDeck(words: readonly NewWord[]): AheadDay['fresh'] {
  const fresh: AheadDay['fresh'] = {};
  for (const { deckId } of words) fresh[deckId ?? ALL_DECKS] = (fresh[deckId ?? ALL_DECKS] ?? 0) + 1;
  return fresh;
}

export async function studyAhead(
  db: DataSource,
  reader: StudyReader,
  settings: StudySettings,
  locale: 'en' | 'es',
): Promise<StudyAhead> {
  const today = todayOf(settings);
  const [decks, coming, context, load] = await Promise.all([
    loadDecks(db, reader.id),
    comingCards(db, reader.id, settings),
    sceneReader(db, reader),
    loadDayLoad(db, reader.id, settings, 120),
  ]);
  const day = await loadDay(db, reader.id, settings, decks);
  const kept = coming.filter((row) => !isNoteTarget(row.word_id));
  const have = kept.map((row) => slotOf(row));
  const supply = await loadSupply(db, reader, context.vocabulary, day, {
    have: have.map((slot) => slot.wordId),
    days: AHEAD_DAYS,
  });

  const stopped = stoppedOn(day, coming);
  const wanted: Array<{ word: NewWord; day: number }> = [];
  const days: AheadDay[] = [];
  for (let n = 0; n < AHEAD_DAYS; n++) {
    const words =
      n === 0
        ? await newWordsToday(supply, day)
        : await newWordsOn(supply, day, today + n, (deckId) => stopped[n]?.has(deckId) === true);
    const some = words.slice(0, AHEAD_NEW - wanted.length);
    wanted.push(...some.map((word) => ({ word, day: today + n })));
    days.push({ day: today + n, rooms: roomsOn(day, n === 0), fresh: countByDeck(some) });
  }
  const dayOfWord = new Map(wanted.map(({ word, day: when }) => [word.wordId, when]));
  const fresh = await newSlots(
    db,
    wanted.map(({ word }) => word),
  );

  const slots = [
    ...have.slice(0, AHEAD_CARDS - fresh.length).map((slot, i) => ({ slot, day: today + (kept[i]?.n ?? 0) })),
    ...fresh.map((slot) => ({ slot, day: dayOfWord.get(slot.wordId) ?? today })),
  ];
  const dayOf = new Map(slots.map(({ slot, day: when }) => [slot.key, when]));
  const cards: AheadCard[] = [];
  for (let from = 0; from < slots.length; from += PIECE) {
    const piece = slots.slice(from, from + PIECE).map(({ slot }) => slot);
    for (const card of await completeCards(db, piece, context, locale, { withLooks: false })) {
      cards.push({ ...card, day: dayOf.get(card.key) ?? today });
    }
  }
  const done = Object.fromEntries(day.waiting.decks.map((id) => [id ?? ALL_DECKS, day.waiting.of(id).finished]));
  return { days, cards, decks: ownSettings(decks), done, load: [...load] };
}
