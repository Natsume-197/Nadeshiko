import type { StudyRules } from '@brigadasos/nadeshiko-shared/study';
import { DECK_NAME_LENGTH, type DeckSettings, settingsIn } from '@brigadasos/nadeshiko-shared/studyApi';
import { InvalidRequestError, NotFoundError } from '@app/errors';
import type { Db } from './db';
import { readDeckSettings, rulesOf, type StudySettings } from './settings';

/**
 * The decks of a reader. A deck has cards, the sources that give it new words (`sources.ts`) and what it decides for
 * itself: everything else goes as in the settings of the reader.
 */

export interface DeckRow {
  id: number;
  name: string;
  own: DeckSettings;
  /** The deck of their Anki that goes in it. */
  ankiDeckId: number | null;
}

/** In the order the reader has put them, here and wherever they are shown: that is the order they give their new words in.
 * The last one made goes first until it is moved. */
export async function loadDecks(db: Db, userId: number): Promise<DeckRow[]> {
  const rows: Array<Omit<DeckRow, 'own'> & { settings: unknown }> = await db.query(
    `SELECT id, name, settings, anki_deck_id AS "ankiDeckId" FROM "StudyDeck"
      WHERE user_id = $1 AND removed_at IS NULL ORDER BY position, id DESC`,
    [userId],
  );
  return rows.map(({ settings, ...deck }) => ({ ...deck, own: readDeckSettings(settings) }));
}

export const MAX_DECKS = 100;

/** Makes a deck, before the ones there are, with a name of this length or the beginning of a longer one. */
export async function insertDeck(
  db: Db,
  userId: number,
  { name, settings = {}, ankiDeckId = null }: { name: string; settings?: DeckSettings; ankiDeckId?: number | null },
): Promise<number> {
  const [deck]: Array<{ id: number }> = await db.query(
    `INSERT INTO "StudyDeck" (user_id, name, settings, anki_deck_id, position)
     SELECT $1, $2, $3::jsonb, $4,
            (SELECT COALESCE(min(position), 1) - 1 FROM "StudyDeck" WHERE user_id = $1 AND removed_at IS NULL)
      WHERE (SELECT count(*) FROM "StudyDeck" WHERE user_id = $1 AND removed_at IS NULL) < ${MAX_DECKS} RETURNING id`,
    [userId, [...name].slice(0, DECK_NAME_LENGTH).join(''), JSON.stringify(settings), ankiDeckId],
  );
  if (!deck) throw new InvalidRequestError(`At most ${MAX_DECKS} decks`);
  return deck.id;
}

/** The name of a deck of the reader. Stops whatever is done with one that is not theirs. */
export async function assertDeck(db: Db, userId: number, deckId: number): Promise<string> {
  const [mine]: Array<{ name: string }> = await db.query(
    `SELECT name FROM "StudyDeck" WHERE id = $1 AND user_id = $2 AND removed_at IS NULL`,
    [deckId, userId],
  );
  if (!mine) throw new NotFoundError('Deck not found');
  return mine.name;
}

/** The deck of their Anki that goes in this one, or 0, which none has. */
export async function ankiDeckIn(db: Db, userId: number, deckId: number): Promise<number> {
  return (await loadDecks(db, userId)).find(({ id }) => id === deckId)?.ankiDeckId ?? 0;
}

/** One deck to look at alone, with the one of their Anki that goes in it, or 0. */
export interface OnlyDeck {
  id: number;
  anki: number;
}

export const onlyDeck = async (db: Db, userId: number, id: number | null): Promise<OnlyDeck | null> =>
  id === null ? null : { id, anki: await ankiDeckIn(db, userId, id) };

export interface ByDeck {
  /** The settings of the reader as this deck has them. Theirs, for a card that is in none. */
  settingsOf: (deckId: number | null) => StudySettings;
  rulesOf: (deckId: number | null) => StudyRules;
}

export function byDeck(settings: StudySettings, decks: readonly DeckRow[]): ByDeck {
  const own = new Map(decks.map((deck) => [deck.id, settingsIn(settings, deck.own)]));
  const settingsOf = (deckId: number | null) => own.get(deckId ?? 0) ?? settings;
  const rules = new Map<StudySettings, StudyRules>();
  return {
    settingsOf,
    rulesOf(deckId) {
      const theirs = settingsOf(deckId);
      const known = rules.get(theirs) ?? rulesOf(theirs);
      rules.set(theirs, known);
      return known;
    },
  };
}

/** What a session tells of the decks: the ones that decide something for themselves. */
export const ownSettings = (decks: readonly DeckRow[]): Array<{ id: number; settings: DeckSettings }> =>
  decks.flatMap(({ id, own }) => (Object.keys(own).length > 0 ? { id, settings: own } : []));

/** The same, for whoever has no other use for the decks. */
export const loadByDeck = async (db: Db, userId: number, settings: StudySettings): Promise<ByDeck> =>
  byDeck(settings, await loadDecks(db, userId));
