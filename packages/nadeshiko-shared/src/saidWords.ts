/** What our model changed or doubts in the words of the titles (`/v1/admin/said-words`), as the server and the pages of an
 * admin tell it. */

export interface SaidWordOption {
  wordId: number;
  headword: string;
  reading: string | null;
  gloss: string;
}

/** The same change in every sentence of a title where it is made, or where the model would make it. */
export interface SaidWordChange {
  /** As it is written in the sentences. */
  surface: string;
  /** The word that its spelling gave. */
  before: SaidWordOption | null;
  /** Null for a name, or when no word is said there. */
  now: SaidWordOption | null;
  isName: boolean;
  /** An admin chose it: no model changes it again. */
  byHand: boolean;
  sentences: Array<{ segmentId: number; publicId: string; start: number; ja: string; translation: string | null }>;
}

/** A version of the model: "v1". */
export type SaidWordVersion = `v${number}`;

export const isSaidWordVersion = (raw: unknown): raw is SaidWordVersion =>
  typeof raw === 'string' && /^v\d{1,4}$/.test(raw);

/** The word from before the model, the one that a version of the model says ("v1"), or another one of the dictionary. */
export type SaidWordChoice = 'before' | SaidWordVersion | number;

/** The most places that one request changes. */
export const MAX_SAID_PLACES = 2_000;

/** What two versions of the model read in another way, in every sentence of a title where they do. */
export interface VersionDifference {
  surface: string;
  before: SaidWordOption | null;
  /** The version in use, and the other one. */
  says: Array<{
    version: SaidWordVersion;
    /** The same as `before` when it leaves the word as it is. Null for a name, or when no word is said there. */
    word: SaidWordOption | null;
    isName: boolean;
    isDoubt: boolean;
  }>;
  sentences: SaidWordChange['sentences'];
}

export interface VersionComparison {
  other: SaidWordVersion;
  differences: VersionDifference[];
}

export interface SaidWordsOfTitle {
  /** The version in use in this title. Null when none has read it. */
  version: SaidWordVersion | null;
  /** What the model was not sure enough to change by itself: nothing is changed there until an admin says so. */
  doubts: SaidWordChange[];
  changes: SaidWordChange[];
  /** Against the last other version that read the title. What an admin decided already is left out. */
  comparison: VersionComparison | null;
}

/** What a version of the model has said in all the titles that it read. */
export interface ModelVersion {
  version: SaidWordVersion;
  isInUse: boolean;
  titles: number;
  changes: number;
  doubts: number;
  /** The sentences of those titles that an admin decided, without the ones that taught it, and in how many it says the same. */
  judged: number;
  right: number;
}

/** `unread` when the version in use has not read all of its sentences, `waiting` when it is in the queue. */
export type ModelTitleState = 'unread' | 'waiting' | 'reading' | 'failed' | 'read';

/** A title, and how far the model has got with it. */
export interface ModelTitle {
  publicId: string;
  title: string;
  japanese: string;
  coverUrl: string;
  state: ModelTitleState;
  /** From 0 to 1, while it is being read. */
  progress: number;
  /** As many as the rows of its page. */
  changes: number;
  sentences: number;
}

/** The most titles that one request puts in the queue. */
export const MAX_RUN_TITLES = 10_000;

/** What keeps the model from reading: its keys are not in this server, they are not good, or it does not answer. */
export type ModelProblem = 'unconnected' | 'key' | 'offline';

/** The titles of the queue since it was last empty, with the ones already read. */
export interface ModelRun {
  titles: number;
  done: number;
  sentences: number;
  /** The sentences that are not read yet. */
  left: number;
}

/** The titles that are being read, or were just now. */
export interface ModelProgress {
  titles: ModelTitle[];
  problem: ModelProblem | null;
  /** Null when nothing is in the queue. */
  run: ModelRun | null;
}

/** All of them. */
export interface ModelTitles extends ModelProgress {
  /** The last one first. */
  versions: ModelVersion[];
  /** How many sentences an admin has decided: they are kept to teach the next version. */
  decided: number;
}
