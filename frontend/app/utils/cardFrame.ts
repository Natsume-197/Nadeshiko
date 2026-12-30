import type { AnkiDeckCard } from '@brigadasos/nadeshiko-shared/ankiDeck';

/** A card as Anki draws it, with all that its frame needs. */
export interface DrawnCard extends Pick<AnkiDeckCard, 'front' | 'back' | 'bodyClass' | 'sounds'> {
  /** Those of its note type, as HTML. */
  styles: string;
  /** Where its files are, by their names. */
  folder: string;
}

/** One side of a card, as Anki gives it to the page that draws it. */
export interface CardSide {
  /** Null while it is on its way. */
  html: string | null;
  /** Anki's own classes, without those of the theme and the device. */
  bodyClass: string;
  back: boolean;
  /** The reader's own card, which may rightly have nothing to see. A template of ours with nothing has failed. */
  isOwn?: boolean;
}

/** What the frame of a card says on the page when the reader does something inside it. */
export const CARD_TOUCH = 'nd-card-touch';

/** The button Anki puts where a card has a sound. */
export const replayButton = (side: 'q' | 'a', index: number) =>
  `<a class="replay-button soundLink" href=# onclick="pycmd('play:${side}:${index}'); return false;">` +
  '<svg class="playImage" viewBox="0 0 64 64" version="1.1"><circle cx="32" cy="32" r="29" />' +
  '<path d="M56.502,32.301l-37.502,20.101l0.329,-40.804l37.173,20.703Z" /></svg></a>';
