import type { AnkiKeptDeck } from './ankiKept';
import type { CardsLeft, StudyRating, StudyRules, StudySchedule } from './study';

/**
 * The Anki decks that are reviewed on the site too (task 73, phase 6): what the add-on, the server and the site say to
 * each other. Anki is the master: the site keeps what Anki last sent, and the answers on their way there.
 */

/** Decks of their Anki that a reader can have here. A subdeck comes with its deck, and takes no place. */
export const MAX_ANKI_DECKS = 10;
/** What one is among the reader's decks, which have the number of their source, and 0 their own words. */
export const ankiDeckNumber = (id: number): number => -id;
export const isAnkiDeck = (number: number | null): number is number => number !== null && number < 0;
/** Whether one of these decks is the other, or comes inside it. */
export function isSameTree(one: string, other: string): boolean {
  const [a, b] = [one, other].map((name) => `${name.normalize('NFC').toLowerCase()}::`) as [string, string];
  return a.startsWith(b) || b.startsWith(a);
}
/** The key of one of its cards among the reader's, by its number in Anki. */
export const ankiCardKey = (id: number | string): string => `anki:${id}`;
export const isAnkiCardKey = (key: string): boolean => key.startsWith('anki:');

/** Cards a deck may have, its subdecks' included. */
export const MAX_DECK_CARDS = 20_000;
export const MAX_DECK_FILE_BYTES = 10_000_000;
/** Of all the files that the next days of a reader's decks need. */
export const MAX_DECK_FILES_BYTES = 2_000_000_000;

/**
 * `asked`: nothing has come from Anki yet. `blocked`: it can't be reviewed here, and `problems` says why. `paused`: its Anki
 * has not come for a long time.
 */
export type AnkiDeckStatus = 'asked' | 'ready' | 'paused' | 'blocked';

/** FSRS is off, it is a filtered deck, it has too many cards, it is no longer in that Anki, or it is now inside another one
 * that is reviewed here. */
export const ANKI_DECK_BLOCKS = ['fsrs', 'filtered', 'big', 'missing', 'inside'] as const;
export type AnkiDeckBlock = (typeof ANKI_DECK_BLOCKS)[number];

/** What a card can have that only works in Anki: typing the answer, a synthetic voice, MathJax, or
 * something brought from another site. */
export const ANKI_CARD_NEEDS = ['typing', 'speech', 'math', 'remote'] as const;
export type AnkiCardNeed = (typeof ANKI_CARD_NEEDS)[number];

/** Senren asks another site for it. We have it, so to the reader it is not missing. */
export const SITE_FONT_AWESOME = 'https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.0.0-beta3/';

/** One of `GET /v1/addon/state`. */
export interface AddonDeck {
  /** This copy of the deck. It goes back with all that is sent for it; 404 means that the reader has removed it. */
  id: number;
  name: string;
  /** Its number in Anki, once it has come from there. From then on the name says nothing: it may have changed. */
  ankiId: number | null;
  status: AnkiDeckStatus;
  /** Answers given here that are not in Anki. They go there even if the deck is paused. */
  answers: number;
  /** The reader has just chosen it, where the site told them that FSRS would be turned on. */
  turnOnFsrs: boolean;
}

/** `POST /v1/addon/deck/answers/claim`, of all the decks that this Anki has. While the reader is still answering there are
 * none, and `wait` says for how many seconds more. */
export interface AnkiDeckDelivery {
  answers: AnkiDeckAnswerToWrite[];
  wait: number | null;
}

export interface AnkiDeckAnswerToWrite {
  id: string;
  card: number;
  at: number;
  rating: StudyRating;
  /** What the reader was told: days, or seconds below zero. */
  interval: number;
  /** Whether the card stays in its steps, even in one that lasts a day. */
  steps: boolean;
  ms: number;
}

/** `POST /v1/addon/deck/answers/done`. `row` is the number that the answer has in Anki's history. */
export type AnkiDeckAnswerResult = { id: string; row: number } | { id: string; refused: 'gone' };

export type AnkiFileMark = [name: string, size: number, modified: number];

/** `POST /v1/addon/deck/plan`: all that the lists need. The answer is what of it is missing here. */
export interface AnkiDeckPlan {
  deck: number;
  cards: Array<[id: number, hash: string]>;
  styles: string[];
  /** In the order of the lists: past the limit, the last ones are left out. */
  files: AnkiFileMark[];
}

export interface AnkiDeckMissing {
  cards: number[];
  styles: string[];
  files: string[];
}

/** By position, what each `[anki:play:q:0]` of a side plays. Null for a synthetic voice. */
export interface AnkiCardSounds {
  front: Array<string | null>;
  back: Array<string | null>;
}

/** `PUT /v1/addon/deck/cards`. */
export interface AnkiDeckCards {
  deck: number;
  /** Each one with the first cards that have it. */
  styles: Array<{ hash: string; css: string }>;
  cards: Array<{
    id: number;
    note: number;
    /** Of everything here but the numbers. */
    hash: string;
    style: string;
    /** As Anki draws them, before it puts in its buttons and its styles. */
    front: string;
    back: string;
    bodyClass: string;
    sounds: AnkiCardSounds;
  }>;
}

/** A card's row as Anki has it now. The add-on makes nothing of it: see `AnkiCard` in `ankiAddon.ts`. */
export type AnkiDeckRow = [
  id: number,
  /** Its own deck, one of `decks`. */
  deck: number,
  type: number,
  queue: number,
  due: number,
  interval: number,
  left: number,
  reps: number,
  lapses: number,
  /** Seconds since 1970. */
  lastReview: number | null,
  stability: number | null,
  difficulty: number | null,
];

/** `PUT /v1/addon/deck`: what counts. Until it arrives, the site goes on with what it had. */
export type AnkiDeckSnapshot =
  | { deck: number; blocked: AnkiDeckBlock }
  | {
      deck: number;
      name: string;
      ankiId: number;
      /** Minutes that the computer's clock is ahead of UTC. */
      utcOffset: number;
      dayStartHour: number;
      /** The number that today has in the collection: a card's `due` counts from it. */
      today: number;
      /** The cards of each study day, from today on, in Anki's order. Each list supposes that the ones before were done. */
      days: Array<{ ends: number; cards: number[] }>;
      /** How the decks of these cards are set up: the preset as Anki writes it in JSON, and what the deck has of its own. */
      decks: Array<{
        id: number;
        preset: unknown;
        retention?: number | null;
        reviewLimit?: number | null;
        newLimit?: number | null;
      }>;
      newCardsIgnoreReviewLimit?: boolean;
      /** Whether Anki puts each review on a quiet day of the ones it can go on. Without that it has no easy days either. */
      loadBalancerEnabled?: boolean;
      cards: AnkiDeckRow[];
      /** How many of the deck's last answers were each button, from Again to Easy. */
      ratings?: [number, number, number, number];
    };

/** `PUT /v1/addon/deck/list`: the cards of the whole deck, whenever they come, for the reader's lists and figures. */
export interface AnkiDeckListing {
  deck: number;
  /** As in the snapshot: the number of today, and when it ends. */
  today: number;
  ends: number;
  /** `cards` are all the ones numbered above `after` and up to `until`. Null is no limit. */
  after: number | null;
  until: number | null;
  cards: AnkiListedCard[];
  /** Every day there is, with the last cards. */
  history: AnkiDeckDone[] | null;
}

export interface AnkiListedCard {
  row: AnkiDeckRow;
  note: number;
  /** Of the cards of a note, the one that says where its word stands. */
  main: boolean;
  /** As their fields have them. */
  word: string;
  reading: string;
  /** Its number in the dictionary, when the note says it. */
  wordId: number | null;
}

/** What was done with the deck on a study day of its computer. */
export type AnkiDeckDone = [
  /** Counted from 1970. */
  day: number,
  answers: number,
  /** Different ones, and those met for the first time. */
  words: number,
  ms: number,
  met: number,
  /** Cards that came back before they were known (`KNOWN_INTERVAL_DAYS`), and how many of them were remembered. */
  young: number,
  youngRemembered: number,
  known: number,
  knownRemembered: number,
  /** How many words more are known since, or how many fewer. */
  learned: number,
  /** Of the cards being learned, the ones learned again, the young and the mature: how many answers were each button, from
   * Again to Easy, one kind after another. */
  buttons: number[],
  /** Milliseconds with each of those kinds. */
  times: number[],
  /** The hours of the computer's clock with answers, and how many of them were right. */
  hours: Array<[hour: number, answers: number, right: number]>,
];

/** `POST /v1/addon/deck/log`: the parts that the history of the deck has, each thirty days counted from 1970, with a mark
 * of what it says. The answer is which of them are missing here. */
export interface AnkiDeckLogPlan {
  deck: number;
  parts: Array<[part: number, mark: string, answers: number]>;
}

export interface AnkiDeckLogMissing {
  parts: number[];
}

/** `PUT /v1/addon/deck/log`: one of those parts, whole. */
export interface AnkiDeckLogPart {
  deck: number;
  part: number;
  mark: string;
  /** From the oldest, as Anki keeps them. */
  answers: AnkiLogRow[];
}

/** An answer in the history of Anki, or a date that somebody changed there. */
export type AnkiLogRow = [
  /** When it was given, which is its number too. */
  at: number,
  card: number,
  ease: number,
  interval: number,
  lastInterval: number,
  factor: number,
  ms: number,
  type: number,
];

export interface AnkiDeckProblems {
  blocked?: AnkiDeckBlock;
  /** Its Anki did not come for two months, and its cards are no longer here. */
  idle?: true;
  /** Cards with each of these. */
  cards?: Partial<Record<AnkiCardNeed, number>>;
  /** Files left out, too large or past the limit. */
  files?: number;
}

/** What is left of today. */
export interface AnkiDeckCounts {
  /** Reviews, and cards in their steps whose minutes are up. */
  due: number;
  /** The ones of `due` that are in their steps. */
  learning: number;
  fresh: number;
  /** Cards in their steps that come back later today. */
  later: number;
  /** Cards answered here today. */
  done: number;
}

export interface AnkiDeckView {
  id: number;
  name: string;
  status: AnkiDeckStatus;
  problems: AnkiDeckProblems;
  /** When its cards last came from Anki. */
  sentAt: number | null;
  /** Answers on their way to Anki, and those it could not take this last week: their card is gone. */
  waiting: number;
  refused: number;
  /** Nothing goes into any Anki for now (`AnkiHold` in `ankiAddon.ts`), so `waiting` wait whatever the reader does. */
  onHold: boolean;
  /** Its cards, and how many of them can only be in Anki: their word is not in the dictionary, or another card has it. */
  cards: number;
  onlyThere: number;
  /** All that was answered to it in Anki has come too, so it can stay here without it. */
  whole: boolean;
  /** The import that is making it a deck of here only, while it lasts. */
  leaving: string | null;
  counts: AnkiDeckCounts;
  minutes: number;
  /** When the next card comes back, with nothing waiting now. */
  nextDueAt: number | null;
  /** What tomorrow brings, with what is left of today. Null when the cards of that day are not here. */
  tomorrow: Pick<AnkiDeckCounts, 'due' | 'fresh'> | null;
  /** The last study day that has its cards here, as `2026-12-29`. Null when there is none left: Anki has to come. */
  until: string | null;
}

/** One that never could come, for something that turning FSRS on does not put right. The next one that is chosen takes its
 * place. */
export const givesWay = ({ status, problems, sentAt }: Pick<AnkiDeckView, 'status' | 'problems' | 'sentAt'>): boolean =>
  status === 'blocked' && sentAt === null && problems.blocked !== 'fsrs';

/** `GET /v1/user/anki/deck`, and what choosing one or going on with it answers. */
export interface AnkiDeckState {
  /** The ones that are reviewed here, in the order they were chosen. */
  decks: AnkiDeckView[];
  /** The ones that left it, while their sentences, pictures and sounds are still to come. */
  kept: AnkiKeptDeck[];
  /** The names of all that there are in the reader's Ankis, and the one they review most. */
  names: string[];
  main: string | null;
  /** FSRS is off in one of them: choosing a deck turns it on. */
  needsFsrs: boolean;
}

export interface AnkiDeckCard {
  id: number;
  deck: number;
  /** Opens the files of its deck at the card host: `/d/<pass>/card.html` and `/d/<pass>/<name>`. It lasts a week. */
  pass: string;
  front: string;
  back: string;
  bodyClass: string;
  sounds: AnkiCardSounds;
  /** Which of `styles`. */
  style: string;
  /** Which of `rules`. A subdeck can have its own. */
  rules: number;
  schedule: StudySchedule;
}

/** How one of its decks works: for `applyReview`, with the card's number as seed. */
export interface AnkiDeckRules extends StudyRules {
  /** False when Anki does not play the sounds of its cards by itself. */
  autoplay?: boolean;
}

/** `POST /v1/user/anki/deck/session`. */
export interface AnkiDeckSession {
  /** There is a deck that gives cards, with or without any for now. */
  ready: boolean;
  /** Those of all the decks asked for, mixed. */
  cards: AnkiDeckCard[];
  /** How many would come after these. */
  more: number;
  moreByKind: CardsLeft;
  /** The ones answered here today that do not come back until another day. */
  done: number;
  counts: AnkiDeckCounts;
  rules: AnkiDeckRules[];
  /** Reviews already on each study day of each deck, to put the next ones on the quiet days as Anki does. A deck of an Anki
   * that does not is not here. */
  load?: Record<number, Array<[number, number]>>;
  styles: Record<string, string>;
  now: number;
}

/** All that drawing its cards takes. */
export type AnkiDrawnCards = Pick<AnkiDeckSession, 'cards' | 'rules' | 'styles'>;

/** One of `POST /v1/user/anki/deck/reviews`. */
export interface AnkiDeckAnswer {
  clientId: string;
  card: number;
  /** The one that dealt it. The card may have changed decks since. */
  deck: number | null;
  rating: StudyRating;
  reviewedAt: number;
  durationMs: number;
  /** What the reader was told (`givenInterval`), and so what Anki will write. */
  interval: number;
}

export interface SavedDeckAnswer {
  clientId: string;
  card: number;
  /** `duplicate`: already here, counted once. `unknown`: there is no deck to take it, so it goes nowhere. */
  status: 'saved' | 'duplicate' | 'unknown';
  /** Null for a card that is not here any more. Its answer goes to Anki all the same. */
  schedule: StudySchedule | null;
}
