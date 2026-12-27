import type { AnkiPlace } from './ankiCards';
import type { AddonDeck } from './ankiDeck';

/** The Anki add-on (task 73, phase 5): what the server, the site and the add-on say to each other. */

/** The oldest Anki that the add-on works in, as Anki writes it. `manifest.json` has the same. */
export const OLDEST_ANKI = '25.09';
/** An add-on older than this says that it has to be updated, and does nothing else. */
export const OLDEST_ADDON = '1.0.0';

/** What a linking code is made of: nothing that reads like something else, and no vowels, so that it spells no word. */
export const LINK_CODE_LETTERS = '23456789BCDFGHJKLMNPQRSTVWXZ';
export const LINK_CODE_LENGTH = 8;

/** A code as the reader writes it, in any case and with or without its dash. Null when it can't be one. */
export function readLinkCode(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > 40) return null;
  const code = raw
    .normalize('NFKC')
    .toUpperCase()
    .replace(/[^0-9A-Z]/g, '');
  const isCode = code.length === LINK_CODE_LENGTH && [...code].every((letter) => LINK_CODE_LETTERS.includes(letter));
  return isCode ? code : null;
}

/** A code as Anki and the site show it. */
export const showLinkCode = (code: string): string => `${code.slice(0, 4)}-${code.slice(4)}`;

/** The Anki that asks: its version, the add-on's, and "Windows", "macOS" or "Linux". */
export interface AnkiAbout {
  anki: string;
  addon: string;
  system: string;
}

/** The names of what a collection has, for the reader to set everything up on the site. */
export interface AnkiNames {
  decks: string[];
  noteTypes: Array<{ name: string; fields: string[] }>;
  /** The deck they review most. */
  main?: string;
  /** Whether FSRS is on. It is one setting for all the decks. */
  fsrs?: boolean;
}

/** A name in a search of Anki, where `*` and `_` stand for other letters. */
export const quotedForAnki = (name: string): string => `"${name.replace(/[\\"*_]/g, '\\$&')}"`;

/** Which cards of Anki to read, and where the word is in them. */
export interface AnkiCardsQuery {
  decksQuery: string;
  wordField: string;
  readingField: string | null;
}

/** The cards a reader's vocabulary comes from, and the days between reviews that make a word known. */
export interface AnkiWords extends AnkiCardsQuery {
  matureIntervalDays: number;
}

/**
 * A card as Anki has it. The add-on makes nothing of it: it stays installed for years, and what a card means is decided
 * here, where it can be corrected.
 */
export interface AnkiCard extends AnkiPlace {
  /** The fields with the word and its reading, as they are written there. */
  word: string;
  reading?: string;
  /** The word's number, in a note that carries it: ours and Jiten's. */
  wordId?: number;
  /** Its history, oldest first. */
  log: Array<
    [at: number, ease: number, interval: number, lastInterval: number, factor: number, ms: number, kind: number]
  >;
}

/** `POST /v1/addon/reviews`, and with `from`, `POST /v1/addon/imports/:id/cards`. */
export interface AnkiCards {
  cards: AnkiCard[];
  /** The moment (ms) of noon on day 0 of the collection: a card's `due` counts days from there. */
  day0: number;
  from?: number;
}

/** `POST /v1/addon/imports`: how many cards will follow, and how the deck they come from is set up. */
export interface AnkiHistoryStart {
  cards: number;
  timeZone?: string;
  /** The deck's preset as Anki writes it in JSON, and what the deck has of its own. */
  preset?: unknown;
  retention?: number;
  dayStartHour?: number;
}

export interface AnkiLink {
  id: string;
  about: AnkiAbout;
  collection: AnkiNames | null;
  /** The reader waits for this Anki to send its whole history. `import` is the one it is sending it to. */
  history: (AnkiCardsQuery & { import: string | null }) | null;
  createdAt: number;
  seenAt: number | null;
  wordsAt: number | null;
  notesAt: number | null;
}

/** `GET /v1/user/anki`. */
export interface AnkiLinks {
  links: AnkiLink[];
  /** The notes made here that are not in Anki, the last ones first: those on their way, and then those it refused. */
  notes: Array<{ id: string; word: string | null; error: AnkiNoteError | null; at: number }>;
  /** See `AnkiHold`: they wait whatever the reader does. */
  onHold: boolean;
}

/** A file of a note: ours, by its address, or one the browser changed, in base64. */
export type NoteFile = { name: string; url: string } | { name: string; data: string };

/** A note on its way to Anki, exactly as AnkiConnect would get it. */
export interface AnkiNote {
  deck: string;
  model: string;
  /** HTML by name of field. */
  fields: Record<string, string>;
  tags: string[];
  media: NoteFile[];
  /** What it is about, to tell the reader which one it was. */
  word?: string;
}

export const MAX_WAITING_NOTES = 200;
export const MAX_NOTE_FILES = 10;
/** Of its fields, and of the whole note as JSON: a sentence joined to its neighbours carries up to 50 seconds of sound. */
export const MAX_NOTE_TEXT_BYTES = 60_000;
export const MAX_NOTE_BYTES = 6_000_000;

/**
 * Why Anki did not take a note: a file could not be brought, its deck takes no notes, there is no such note type, its
 * first field came out empty, it is there already, or its cloze is wrong. `failed` is anything else.
 */
export const ANKI_NOTE_ERRORS = ['files', 'deck', 'type', 'empty', 'duplicate', 'cloze', 'failed'] as const;
export type AnkiNoteError = (typeof ANKI_NOTE_ERRORS)[number];

/** `GET /v1/addon/state`: everything the add-on needs to know before it works. */
export interface AddonState {
  account: { name: string };
  options: { words: boolean; reviews: boolean };
  /** Null until the reader has set up their vocabulary. */
  words: AnkiWords | null;
  /** Where the answers of every day come from. A card in several goes with the first. */
  reviews: AnkiCardsQuery[];
  /** The last history of Anki that the reader has brought in. After a new one, all the answers have to be sent again: the
   * ones of cards that were not here yet were left out. */
  imported: string | null;
  /** How the reader's notes are filled, one for each of their note types. */
  profiles: Array<{
    deck: string;
    model: string;
    key: string | null;
    fields: Array<{ key: string; value: string }>;
    tags: string[];
  }>;
  /** Notes on their way. */
  waiting: number;
  /** Nothing is given to any Anki for now, neither those notes nor the answers of the decks (`AnkiHold`). */
  onHold: boolean;
  /** An add-on older than this has to be updated. */
  minVersion: string;
  history: AnkiCardsQuery | null;
  /** The ones that are reviewed on the site too. */
  decks: AddonDeck[];
  /** Words studied on the site, for their own deck in Anki, that this Anki could take: new ones, or with answers that it
   * does not have (`ankiOwn.ts`). */
  own: number;
  /** Notes and files that cards of a deck that left Anki are waiting for (`ankiKept.ts`). */
  kept: number;
}

/** Which titles the panel under the decks shows: the ones their decks are made of, the ones they are watching, or the ones
 * they have pinned in Anki. */
export const PROGRESS_FROM = ['decks', 'watching', 'pinned'] as const;
export type ProgressFrom = (typeof PROGRESS_FROM)[number];

/** `GET /v1/addon/progress`: all of it is stored ahead. */
export interface AddonProgress {
  /** Words they know now. 0 until they have set up their vocabulary. */
  known: number;
  /** How many they knew since each moment, in seconds, the oldest first: a week, and what was there before it. The add-on
   * makes the days, because each Anki has its hour for them. */
  history: Array<[at: number, known: number]>;
  /** The one that was used, for who has not chosen. */
  from: ProgressFrom;
  titles: AddonTitle[];
  /** Some have never been counted. They will be in a moment. */
  pending: boolean;
  /** Where they can make a deck of a title. */
  page: string;
}

/** Percentages. `…Up` is how much each has grown in a week, or null if it was not counted before. */
export interface AddonTitle {
  id: string;
  /** In the language they have chosen on the site for the names of titles. */
  title: string;
  url: string;
  cover: string;
  /** Of the words that are said in it, and of the different ones. */
  words: number;
  wordsUp: number | null;
  unique: number;
  uniqueUp: number | null;
  /** Of its sentences, the ones they would understand and the ones that have only one word to learn. Null for who is not a
   * member, as on the site. */
  sentences: number | null;
  nearly: number | null;
}

/** `GET /v1/addon/titles?q=`: what they can pin. Without `q`, the ones of their decks and the ones they are watching. */
export interface AddonTitles {
  titles: Array<{ id: string; title: string }>;
}

/** Another scene for a word, ready to be shown and to be put in a note. */
export interface AddonScene {
  id: string;
  /** Plain text, with the word inside `<b>`. */
  sentence: string;
  /** The same with furigana as Anki writes it: `<b> 猫[ねこ]</b>がいる。` */
  reading: string;
  /** Plain text in the reader's languages, in their order. */
  translations: { en?: string; es?: string };
  title: string;
  /** Null in a film. */
  episode: number | null;
  /** The name a chapter has in its book. */
  chapter: string | null;
  /** `0:12:04`. */
  time: string;
  /** Its page on the site. */
  url: string;
  /** Names of its files in `media`. */
  picture: string;
  sound: string;
  /** HTML by placeholder of the reader's profile. */
  values: Record<string, string>;
  media: Array<{ name: string; url: string }>;
}

/** `POST /v1/addon/scenes`. */
export interface AddonScenes {
  scenes: AddonScene[];
  /** Why there can be none: the dictionary does not have the word, or has several and the reader has not said which, or
   * nothing goes into Anki now (`AnkiHold`). The add-on has a text with each of these names. */
  why: 'unknown' | 'ambiguous' | 'hold' | null;
}

/**
 * `GET /v1/admin/anki`, and what `PUT` of `{ onHold }` answers. On hold, nothing goes into the Anki of any reader: what they
 * do here waits, and goes in once an administrator lets it.
 */
export interface AnkiHold {
  onHold: boolean;
  /** Since when, and who did it. */
  since: number | null;
  by: string | null;
  /** What waits for an Anki, and of how many readers. */
  answers: number;
  notes: number;
  readers: number;
  /** When something last went in. */
  lastAt: number | null;
}
