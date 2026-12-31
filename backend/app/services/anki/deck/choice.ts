import type { DataSource } from 'typeorm';
import type { AnkiNames } from '@brigadasos/nadeshiko-shared/ankiAddon';
import {
  type AnkiDeckState,
  type AnkiDeckView,
  givesWay,
  isSameTree,
  MAX_ANKI_DECKS,
} from '@brigadasos/nadeshiko-shared/ankiDeck';
import { ANKI_OWN_DECK } from '@brigadasos/nadeshiko-shared/ankiOwn';
import { estimateMinutes, type StudyPace } from '@brigadasos/nadeshiko-shared/studyPace';
import { DuplicateKeyError, InvalidRequestError } from '@app/errors';
import { changeStudy, type Db } from '@app/services/study/db';
import { insertDeck } from '@app/services/study/decks';
import { keptDecks } from '@app/services/study/own/fromAnki';
import { studyPace } from '@app/services/study/summary';
import { wordsFromDecks } from '../decks';
import { isOnHold } from '../hold';
import { LINKED } from '../links';
import { isOwnDeckOn } from '../own';
import { countWaiting, dropUnsent } from './answers';
import { type Deck, loadDecks } from './deck';
import { IS_WHOLE } from './log';
import { deckToday, NO_COUNTS, sumOf } from './today';

/** What the reader does with their decks on the site: choose them, let one go, and see how they are. */

/** What the reader's Ankis have said of their decks. The one that was here last goes first. */
async function decksThere(db: Db, userId: number): Promise<Omit<AnkiDeckState, 'decks' | 'kept'>> {
  const ankis: Array<Pick<AnkiNames, 'decks' | 'main' | 'fsrs'>> = await db.query(
    `SELECT l.collection->'decks' AS decks, l.collection->>'main' AS main, (l.collection->'fsrs')::boolean AS fsrs
       FROM ${LINKED} WHERE l.user_id = $1 AND l.collection IS NOT NULL
      ORDER BY COALESCE(l.seen_at, l.created_at) DESC, l.id`,
    [userId],
  );
  const isOn = await isOwnDeckOn(db, userId);
  // The words of the deck that is made of ours are here already.
  const isOurs = (name: string) => isOn && isSameTree(name, ANKI_OWN_DECK);
  return {
    names: [...new Set(ankis.flatMap(({ decks }) => decks))].filter((name) => !isOurs(name)),
    main: ankis.find(({ main }) => main && !isOurs(main))?.main ?? null,
    needsFsrs: ankis.some(({ fsrs }) => fsrs === false),
  };
}

async function viewOf(
  db: DataSource,
  userId: number,
  deck: Deck,
  { pace, onHold }: { pace: StudyPace; onHold: boolean },
): Promise<AnkiDeckView> {
  const [today, waiting, [row]] = await Promise.all([
    deckToday(db, userId, deck),
    countWaiting(db, [deck]),
    db.query(
      `SELECT (SELECT count(*)::int FROM "AnkiReview"
                WHERE user_id = $1 AND deck_id = $2 AND refused IS NOT NULL AND claimed_at > now() - interval '7 days') AS refused,
              (SELECT count(*)::int FROM "AnkiEntry" WHERE deck_id = $2) AS cards,
              (SELECT (count(*) - count(DISTINCT word_id) FILTER (WHERE main))::int FROM "AnkiEntry" WHERE deck_id = $2) AS "onlyThere",
              (SELECT ${IS_WHOLE} FROM "AnkiDeck" d WHERE id = $2) AS whole`,
      [userId, deck.id],
    ) as Promise<Array<Pick<AnkiDeckView, 'refused' | 'cards' | 'onlyThere' | 'whole'>>>,
  ]);
  const next = today && (await deckToday(db, userId, deck, today.ends));
  const counts = today?.counts ?? NO_COUNTS;
  return {
    id: deck.id,
    name: deck.name,
    status: deck.status,
    problems: deck.problems,
    sentAt: deck.sentAt,
    waiting,
    refused: row?.refused ?? 0,
    onHold,
    cards: row?.cards ?? 0,
    onlyThere: row?.onlyThere ?? 0,
    whole: row?.whole ?? false,
    leaving: deck.leaving,
    counts,
    minutes: estimateMinutes(pace, counts.due + counts.later, counts.fresh),
    nextDueAt: today?.nextDueAt ?? null,
    // Without its list, what is known of tomorrow is only what was failed today.
    tomorrow: next?.until ? { due: next.counts.due + next.counts.later, fresh: next.counts.fresh } : null,
    until: today?.until ?? null,
  };
}

export async function deckState(db: DataSource, userId: number): Promise<AnkiDeckState> {
  const [decks, kept, there, pace, onHold] = await Promise.all([
    loadDecks(db, userId),
    keptDecks(db, userId),
    decksThere(db, userId),
    studyPace(db, userId),
    isOnHold(db),
  ]);
  return { decks: await Promise.all(decks.map((deck) => viewOf(db, userId, deck, { pace, onHold }))), kept, ...there };
}

/** What is left of all of them today, in the few numbers that the rest of the site shows. */
export async function deckWaiting(
  db: DataSource,
  userId: number,
): Promise<{ due: number; learning: number; later: number; fresh: number; minutes: number }> {
  const decks = await loadDecks(db, userId);
  const today = await Promise.all(decks.map((deck) => deckToday(db, userId, deck)));
  const { due, learning, later, fresh } = sumOf(today.flatMap((one) => one?.counts ?? []));
  if (due + later + fresh === 0) return { due, learning, later, fresh, minutes: 0 };
  return { due, learning, later, fresh, minutes: estimateMinutes(await studyPace(db, userId), due + later, fresh) };
}

/** Takes the ones that could never come out of the decks here, and those of here that were only for them. */
async function letGo(db: Db, decks: readonly Deck[]): Promise<void> {
  const ids = decks.map(({ id }) => id);
  await db.query(
    `DELETE FROM "StudyDeck" d WHERE d.anki_deck_id = ANY($1)
        AND NOT EXISTS (SELECT 1 FROM "StudyCard" c WHERE c.deck_id = d.id)
        AND NOT EXISTS (SELECT 1 FROM "StudySource" s WHERE s.deck_id = d.id)`,
    [ids],
  );
  await db.query(`DELETE FROM "AnkiDeck" WHERE id = ANY($1)`, [ids]);
}

/** Chooses one more deck to review here, in a new deck with its name or `into` one there is. */
export async function chooseDeck(
  dataSource: DataSource,
  userId: number,
  name: string,
  into: number | null = null,
): Promise<void> {
  await changeStudy(dataSource, userId, (db) => chooseIn(db, userId, name, into));
}

/** The same as part of a change already under way. Returns its number. */
export async function chooseIn(db: Db, userId: number, name: string, into: number | null): Promise<number> {
  if (!(await decksThere(db, userId)).names.includes(name)) {
    throw new InvalidRequestError('None of the linked Ankis has this deck');
  }
  const decks = await loadDecks(db, userId);
  const deck = decks.find((one) => one.name === name);
  if (deck) {
    // The same again, after setting it right in Anki: it may even be another deck with that name.
    await db.query(
      `UPDATE "AnkiDeck" SET status = 'asked', anki_id = NULL, link_id = NULL, problems = NULL
        WHERE id = $1 AND status = 'blocked'`,
      [deck.id],
    );
    return deck.id;
  }
  // A card would come twice, once with each.
  const kept = decks.filter((one) => !givesWay(one));
  if (kept.some((one) => isSameTree(one.name, name))) {
    throw new InvalidRequestError('This deck is inside another one that is here, or has one of them inside');
  }
  if (kept.length >= MAX_ANKI_DECKS) throw new InvalidRequestError('There is no room for more decks');
  await letGo(db, decks.filter(givesWay));
  const [made]: Array<{ id: number }> = await db.query(
    `INSERT INTO "AnkiDeck" (user_id, name) VALUES ($1, $2) RETURNING id`,
    [userId, name],
  );
  const ankiDeckId = made?.id ?? 0;
  if (into === null) await insertDeck(db, userId, { name: name.split('::').at(-1) ?? name, ankiDeckId });
  else {
    await db.query(`UPDATE "StudyDeck" SET anki_deck_id = $3 WHERE user_id = $1 AND id = $2 AND anki_deck_id IS NULL`, [
      userId,
      into,
      ankiDeckId,
    ]);
  }
  const names = (all: Deck[]) => all.map((one) => one.name);
  await wordsFromDecks(db, userId, names(decks), [...names(kept), name]);
  return ankiDeckId;
}

/** Goes on with a deck that stopped because its Anki had not come for months. */
export async function resumeDeck(dataSource: DataSource, userId: number, id: number): Promise<void> {
  await changeStudy(dataSource, userId, (db) =>
    db.query(
      `UPDATE "AnkiDeck" SET problems = problems - 'idle',
              status = CASE WHEN problems ? 'blocked' THEN 'blocked' WHEN sent_at IS NULL THEN 'asked' ELSE 'ready' END
        WHERE user_id = $1 AND id = $2 AND status = 'paused'`,
      [userId, id],
    ),
  );
}

/** Its cards and files go with it. The answers that got to Anki stay as the reader's history. `lose` accepts that the
 * others never do. */
export async function removeDeck(dataSource: DataSource, userId: number, id: number, lose: boolean): Promise<void> {
  await changeStudy(dataSource, userId, async (db) => {
    const decks = await loadDecks(db, userId);
    const deck = decks.find((one) => one.id === id);
    if (!deck) return;
    if (deck.leaving) throw new InvalidRequestError('Its cards are still coming to a deck of here');
    if (!lose && (await countWaiting(db, [deck])) > 0) {
      throw new DuplicateKeyError('Some answers to this deck are not in Anki yet');
    }
    await dropUnsent(db, id);
    await db.query(`DELETE FROM "AnkiDeck" WHERE id = $1`, [id]);
    const names = decks.map((one) => one.name);
    const left = names.filter((name) => name !== deck.name);
    if (left.length > 0) await wordsFromDecks(db, userId, names, left);
  });
}
