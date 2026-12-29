import type { SourceName } from '~/utils/study';

/** The ways to have a deck. */
export const DECK_WAYS = ['show', 'list', 'text', 'downloaded', 'kana', 'kanji', 'anki', 'empty'] as const;
export type DeckWay = (typeof DECK_WAYS)[number];

/** What the lists of words are for. */
export type ListGroup = 'jlpt' | 'themes';

/** What the window that makes decks begins with. */
export interface NewDeckStart {
  /** The deck that gets the sources. Without one, a new deck is made. */
  deck?: { id: number; name: string };
  /** What they have chosen already, on the start page. */
  way?: DeckWay;
  /** What they were looking at when they chose to study its words. It goes to a new deck, or to one that they have. */
  source?: SourceName;
}

/** The window that makes a deck or adds sources to one, open while there is something here. It is in the layout. */
export const useNewDeck = () => useState<NewDeckStart | null>('nd-study-new-deck', () => null);
