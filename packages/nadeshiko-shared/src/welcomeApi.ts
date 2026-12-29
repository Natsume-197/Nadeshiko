/** What the welcome and the API send each other. */

export interface WelcomeScene {
  /** The public id of the scene, to save it with a card. */
  id: string;
  /** The public id of its title: two in a row from the same one look alike. */
  show: string;
  /** The sentence, cut where it says the word. */
  before: string;
  said: string;
  after: string;
  translation: string;
  image: string;
  audio: string;
}

export interface WelcomeWord {
  id: number;
  word: string;
  reading: string;
  meaning: string;
  /** How common it is, 1 for the most. */
  rank: number;
  /** One that does not exist and can take its place in the scene. */
  madeUp?: string;
  scene: WelcomeScene;
}

export interface Welcome {
  /** What the test can ask. */
  words: WelcomeWord[];
  /** For somebody who starts from nothing. */
  greetings: Array<{ romaji: string; scene: WelcomeScene }>;
  /** Words with the scenes that say them, for the search card. What they mean is in English, as Search says it whatever
   * the language of the page. */
  searches: Array<{ word: string; reading: string; meaning: string; scenes: WelcomeScene[] }>;
}

export interface WelcomeAnswer {
  /** The word asked, or the one whose place a made-up word took. */
  id: number;
  known: boolean;
  madeUp?: boolean;
}

/** What the test changed in the reader's vocabulary, to put it back as it was. What they change later is left alone. */
export interface WelcomeUndo {
  /** The moment it was written with, in every row of the test. */
  at: string;
  /** The most common words that count as known: what they had said, and what the test says. */
  rank: { before: number | null; after: number };
  /** The JLPT lists that the test added. */
  lists: string[];
  /** The words it marked: those that had no mark, and those that said the opposite. */
  marked: number[];
  turned: number[];
}

/** What somebody knows. */
export interface WelcomeKnown {
  /** Words that count as known now. */
  known: number;
  /** How many they know from the most common words to the rare ones, each from 0 to 1. */
  bars: number[];
}

export interface WelcomeResult extends WelcomeKnown {
  /** Sentences of each 100 with no word that is new to them. */
  sentences: number;
  /** Some of those. */
  scenes: WelcomeScene[];
  /** Missing when nothing was changed. */
  undo?: WelcomeUndo;
}
