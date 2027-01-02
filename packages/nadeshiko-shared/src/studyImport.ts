import type { FsrsVersion } from './fsrs';
import { DAY_MS } from './studyDay';

/**
 * Cards on their way in from another app (task 73). The browser reads the file and sends its cards in this shape,
 * whatever app they come from; the server finds their words and brings them in with their history.
 */

export const IMPORT_SOURCES = ['anki', 'jiten', 'jpdb', 'nadeshiko'] as const;
export type ImportSource = (typeof IMPORT_SOURCES)[number];

/** Cards of one import, and answers of one card. */
export const IMPORT_MAX_CARDS = 50_000;
export const IMPORT_MAX_REVIEWS = 2_000;
/** Cards and characters of JSON in one request, whichever comes first. */
export const IMPORT_CHUNK_CARDS = 500;
export const IMPORT_CHUNK_CHARS = 1_000_000;

/**
 * An answer: when (ms), what (1 to 4; 0 is a card started over there), how long it took (ms, 0 if unknown) and what it
 * gave: days when positive, seconds when negative, 0 when the file does not say. Our own backup adds its id, the scene it
 * showed and where it was given (`web`, `anki` or `import`), so that it comes back as the same answer.
 */
export type ImportedReview = [
  at: number,
  rating: number,
  ms: number,
  interval: number,
  id?: string | null,
  segment?: string | null,
  origin?: string,
];

/** The longest sentence, meaning and note that a card keeps, and the longest name of a file on most computers. */
export const MAX_SENTENCE = 500;
export const MAX_MEANING = 500;
export const MAX_NOTE = 1000;
export const MAX_FILE_NAME = 255;

/** Text of at most `max` letters, or nothing. */
export function textOf(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  // Neither a null character nor half a letter can be stored.
  const text = value.replaceAll('\0', '').trim().slice(0, max);
  return text.replace(/[\ud800-\udbff]$/, '') || undefined;
}

/** A file that a card had there: its name and its size, 0 when it is not known. Together they say which one it is. */
export type ImportedFile = [name: string, size: number];

/** What a card had of its own: the sentence it was made from, with its picture and its sound, and the word said alone. */
export interface ImportedScene {
  sentence?: string;
  /** Where the sentence has the word, when it was marked there. */
  marked?: [from: number, to: number];
  translation?: string;
  picture?: ImportedFile;
  sound?: ImportedFile;
  wordSound?: ImportedFile;
}

/** The files of a card, each by its place here. */
export const OWN_FILES = ['picture', 'sound', 'wordSound'] as const satisfies ReadonlyArray<keyof ImportedScene>;
/** Past them, a file that the look of its cards names. The number of the card is then the one of the file. */
export const LOOK_FILE = OWN_FILES.length;

/**
 * How the cards of a deck of Anki look there, to look the same here: the templates of each kind of note, and what each note
 * says. Both come as `packText` leaves them, and only the browser that shows the card reads them.
 */
export interface ImportedNoteType {
  name: string;
  /** An `AnkiNoteType`. */
  data: string;
  /** The ones that its templates and its styles name. */
  files?: ImportedFile[];
}

/** What a note says, packed inside an `ImportedNote`. */
export interface NoteText {
  /** In the order of the fields of its kind. */
  fields: string[];
  tags?: string;
}

export interface ImportedNote {
  /** What it says first, to call its cards something when they are of no word. */
  title?: string;
  /** A `NoteText`. */
  data: string;
  files?: ImportedFile[];
}

export interface ImportedLook {
  /** Its kind of note, by its place among those that the import began with. */
  type: number;
  /** The number of its note in Anki, and which of the cards of that note it is, from 0. */
  note: number;
  ord: number;
  /** Its deck there, after the ones it is inside of. */
  deck?: string;
  /** Only the first card of a note to be sent brings it. */
  text?: ImportedNote;
}

/** Kinds of note of an import, and letters of the longest one and of the longest note, packed. One that is longer looks as
 * our cards do. */
export const MAX_NOTE_TYPES = 200;
export const MAX_NOTE_TYPE_CHARS = 2_000_000;
export const MAX_NOTE_CHARS = 700_000;
/** Files that a note can name. */
export const MAX_NOTE_FILES = 500;
export const MAX_TITLE = 120;

/** Bytes of one of them, of all those of a reader, and of the ones that come together; and how many come together. */
export const MAX_OWN_FILE_BYTES = 10_000_000;
export const MAX_OWN_FILES_BYTES = 5 * 1024 ** 3;
export const OWN_BATCH_BYTES = 4_000_000;
export const OWN_BATCH_FILES = 100;

/** `GET /v1/user/study/files/missing`: one that has yet to come for a card here. `file` is its place in `OWN_FILES`, or
 * `LOOK_FILE`. */
export type MissingFile = [card: number, file: number, name: string, size: number];

/** `POST /v1/user/study/files`: a line of JSON with this, and then the files one after another. */
export interface SentFiles {
  reader: number;
  files: Array<[card: number, file: number, bytes: number]>;
}

/** `GET /v1/user/study/files`: what the reader has here of their own. */
export interface OwnFilesHere {
  files: number;
  bytes: number;
  /** Bytes they may have. */
  limit: number;
  /** Files of their cards that have yet to come. */
  missing: number;
}

export interface ImportedCard {
  /** The word as the file writes it. Empty on a card with a look of its own that is of no word. */
  word: string;
  reading?: string;
  /** Its JMdict number, when the file has one. */
  wordId?: number;
  /** `known` and `ignored` are words the other app never asks about: they become vocabulary, not cards. */
  state: 'new' | 'learning' | 'review' | 'known' | 'ignored';
  paused?: boolean;
  /** When it comes back (ms), and the days it was given, when the file says so. */
  dueAt?: number;
  days?: number;
  addedAt?: number;
  /** Oldest first. */
  reviews?: ImportedReview[];
  meaning?: string;
  note?: string;
  /** The name of its deck. */
  deck?: string;
  own?: ImportedScene;
  /** When it is to look as it did there. Then it comes even if the dictionary does not have its word. */
  look?: ImportedLook;
  /** Only in our own backup: the card's key, where it was added from and the scene it keeps. */
  key?: string;
  addedFrom?: string;
  segment?: string;
  pinned?: boolean;
}

/** The way the other app was set up, for a reader who wants to go on with the same dates. */
export interface ImportedSettings {
  /** The version of FSRS that worked out its dates, in an app that says so. */
  fsrs?: FsrsVersion;
  /** Of that version. Without them it went by the usual ones. */
  weights?: number[];
  retention?: number;
  dayStartHour?: number;
  newPerDay?: number;
  learningSteps?: number[];
  relearningSteps?: number[];
  /** Days, only of an app that has a limit. */
  longestWait?: number;
  /** What each day of the week can have, Sunday first, when they are not all the same. */
  weekdayLoad?: number[];
}

/** What starts an import. */
export interface ImportStart {
  source: ImportSource;
  /** Cards that will follow. */
  cards: number;
  settings?: ImportedSettings | null;
  /** The device's, for a reader who never studied here: which day an answer or a date falls on depends on it. */
  timeZone?: string;
  /** The name of the deck for the cards that do not say theirs. */
  deck?: string;
  /** The kinds of note of the cards with a look of their own. */
  types?: ImportedNoteType[];
}

export type ImportStatus = 'receiving' | 'checking' | 'ready' | 'applying' | 'done' | 'failed' | 'cancelled' | 'undone';

/** What an import would bring, or brought. */
export interface ImportFound {
  /** Words that get a card, and the cards of no word that come with a look of their own. */
  words: number;
  /** Words already studied here, whose histories are joined. */
  merged: number;
  reviews: number;
  /** Words that only join the reader's vocabulary, as known or ignored. */
  vocabulary: number;
  paused: number;
  /** Words the reader had marked as mastered that arrive as active cards and will return to reviews. */
  unmarked?: number;
  /** Cards waiting for an answer today, once everything is in. */
  due: number;
  /** Pictures and sounds that the cards bring, and the bytes to send for them. */
  pictures: number;
  sounds: number;
  bytes: number;
  /** Of the words that get a card, the ones that our scenes say. The imports from before this was counted do not have it,
   * nor the next ones. */
  scenes?: number;
  /** Cards that come with a note, which says something else than what their words mean. */
  notes?: number;
  /** Words that had been deleted here, which come back with the progress they had. */
  back?: number;
  /** Meanings and notes for cards that were here without them. */
  texts?: number;
  /** Cards that will look as they did in the other app. */
  looks?: number;
  /** Cards left out because the dictionary does not have the word, or has several and the file does not say which. */
  unknown: number;
  ambiguous: number;
  /** Some of the ones left out, to show the reader. */
  examples: Array<{ word: string; reading: string | null; why: 'unknown' | 'ambiguous' }>;
}

export interface StudyImport {
  id: string;
  source: ImportSource;
  /** The deck of their Anki that stays only here with it, by its name there. */
  kept: string | null;
  status: ImportStatus;
  createdAt: number;
  /** Cards the browser announced, and how many have arrived. */
  cards: number;
  received: number;
  /** 0 to 1, while it checks or brings them in. */
  progress: number;
  found: ImportFound | null;
  settings: ImportedSettings | null;
  error: string | null;
}

/** Dates before this one are mistakes, or a zero that means there is none. */
const FIRST_DATE = Date.UTC(2000, 0, 1);
/** Some apps write a date thousands of years away for words that never come back. */
const FAR_AWAY = Date.UTC(2200, 0, 1);

/** A moment in milliseconds, or nothing. */
export function dateOf(ms: number | undefined): number | undefined {
  return ms !== undefined && ms >= FIRST_DATE && ms < FAR_AWAY ? Math.round(ms) : undefined;
}

/** Whole days between two moments, one at least. */
export const daysBetween = (from: number, to: number): number => Math.max(1, Math.round((to - from) / DAY_MS));

/** The answers of one card, oldest first, and only the latest when there are too many. Nothing when it has none. */
export function historyOf(reviews: ImportedReview[]): ImportedReview[] | undefined {
  if (reviews.length === 0) return undefined;
  return reviews.sort((a, b) => a[0] - b[0]).slice(-IMPORT_MAX_REVIEWS);
}
