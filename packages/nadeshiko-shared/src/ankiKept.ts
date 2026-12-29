import type { ImportedFile, MissingFile } from './studyImport';

/**
 * What the cards of a deck that left their Anki (`StudyImport.kept`) had of their own there: what their words mean and what
 * was noted about them, their sentences, pictures and sounds. They come after the cards, whenever that Anki is open. The
 * add-on sends the notes as they are, and what is in them is worked out here (`ankiScenes.ts`, `ankiTexts.ts`), where it
 * can be corrected.
 */

/** Notes of one delivery, some more of the same type that show what its fields have, and letters of a field. */
export const MAX_KEPT_NOTES = 500;
export const MAX_KEPT_SAMPLES = 60;
export const MAX_KEPT_FIELD = 10_000;

/** A file that has yet to come, and the deck of its card. */
export type KeptFile = [...file: MissingFile, deck: number];

/** `GET /v1/addon/kept`: what has to come. */
export interface AddonKept {
  /** The cards whose notes have to come, by their numbers there. `id` is the import that has the deck. */
  decks: Array<{ id: number; cards: number[] }>;
  /** Once a deck has all its notes. Those of the cards that come up first, first. */
  files: KeptFile[];
}

/** `POST /v1/addon/kept/notes`: some notes of one type. */
export interface AddonKeptNotes {
  deck: number;
  fields: string[];
  /** The field that has the word, by its place. */
  word: number;
  samples: string[][];
  notes: Array<{ card: number; guid: string; fields: string[] }>;
  /** The files that these name and that this Anki has. */
  files: ImportedFile[];
}

/** `POST /v1/addon/kept/done`: this Anki has sent all that it has of a deck, and these cards are no longer in it. */
export interface AddonKeptDone {
  deck: number;
  gone: number[];
}

/** What the reader is told of a deck whose sentences, pictures and sounds are still to come. */
export interface AnkiKeptDeck {
  /** The import that has it, and the deck here that has its cards. */
  id: number;
  deck: number;
  /** How many of its files are here, and of how many. Null while its notes are still to come. */
  files: { here: number; all: number } | null;
  /** The rest does not fit. */
  full: boolean;
}
