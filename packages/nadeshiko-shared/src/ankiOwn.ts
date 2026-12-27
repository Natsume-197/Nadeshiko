/**
 * The words that a reader studies here, in a deck of their own in their Anki (task 73). The browser makes the notes, with
 * the languages and the readings that the reader sees; the server adds the history of each card when Anki comes for it; and
 * from then on each side gets the answers given in the other.
 */

/** The deck. A name that hardly anybody has already. */
export const ANKI_OWN_DECK = 'Nadeshiko SRS';
/** On each of its notes, to find them wherever the reader moves them. */
export const ANKI_OWN_TAG = 'nadeshiko-srs';

/** Our design for Anki, as `nadeshikoNoteType` makes it. */
export interface OwnNoteType {
  id: number;
  name: string;
  fields: string[];
  front: string;
  back: string;
  css: string;
}

/** `GET` and `PUT /v1/user/anki/own`. */
export interface AnkiOwnState {
  on: boolean;
  /** Words that are in Anki. */
  there: number;
  /** Words whose note is made and that wait for an Anki to open. */
  waiting: number;
  /** Words without a note yet: a browser has to make it. */
  lacking: number;
}

/** A file of ours by its address, or one that the reader brought, only by its name. */
export type OwnNoteFile = { name: string; url?: string };

/** `POST /v1/user/anki/own/notes`, up to `MAX_OWN_NOTES` at once. */
export interface OwnNote {
  /** Of the card (`studyCardKey`). */
  key: string;
  /** HTML by name of field, without the empty ones. */
  fields: Record<string, string>;
  tags: string[];
  media: OwnNoteFile[];
}
export const MAX_OWN_NOTES = 40;

/** A row of the history, as in `AnkiCard`. */
export type OwnLogRow = [
  at: number,
  ease: number,
  interval: number,
  lastInterval: number,
  factor: number,
  ms: number,
  kind: number,
];

/** A card for Anki: whole the first time, and later only the answers that Anki does not have. */
export interface AddonOwnCard {
  id: string;
  /** The one of its note. */
  guid: string;
  /** Null when Anki has it already. */
  note: {
    fields: Record<string, string>;
    tags: string[];
    media: Array<{ name: string; url: string } | { name: string; data: string }>;
    suspended: boolean;
    /** 0 new, 1 learning, 2 review, 3 relearning. */
    type: number;
    /** The study day it comes back on (`2026-12-31`), of one in review. */
    day: string | null;
    /** The moment (ms), of one in its steps. */
    dueAt: number;
    interval: number;
    reps: number;
    lapses: number;
    /** Steps left. */
    left: number;
    log: OwnLogRow[];
  } | null;
  /** The ones given here: days, or seconds below zero in `interval`. */
  answers: Array<{ id: string; at: number; rating: number; interval: number; steps: boolean; ms: number }>;
}

/** `POST /v1/addon/own/claim`. `wait`: the reader is answering, and in so many seconds they may have stopped. */
export interface AddonOwnDelivery {
  deck: string;
  tag: string;
  type: OwnNoteType | null;
  cards: AddonOwnCard[];
  wait: number | null;
}

/** `POST /v1/addon/own/done`. `gone`: this Anki does not have it. */
export interface AddonOwnResult {
  id: string;
  gone?: boolean;
}
