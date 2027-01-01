import type { AnkiDeckState, AnkiDrawnCards } from './ankiDeck';
import type { FsrsVersion } from './fsrs';
import type { NewWordsPlace, StudyRules, StudySchedule } from './study';
import { studyWeekday } from './studyDay';
import type { StudyPace } from './studyPace';

/**
 * What the server and the site say to each other about studying (`/v1/user/study`, task 73): the shapes of the answers
 * and the values that both accept. What holds a scene or a word of the dictionary is on each side, with its own types.
 */

/** What the front of a card shows. A `hint` is the sentence covered under the word. */
export const STUDY_FRONTS = ['word', 'sentence', 'both', 'hint'] as const;
/** When the front has the reading over the word. */
export const FRONT_READINGS = ['never', 'new', 'always'] as const;
/** Where the picture of the scene goes: with the answer, on the front too, there but covered, or nowhere. */
export const PICTURE_PLACES = ['back', 'front', 'covered', 'never'] as const;
/** What sounds by itself with the front. `new` is the word, and only of new cards. */
export const FRONT_SOUNDS = ['none', 'new', 'word', 'scene'] as const;
/** The same with the answer. */
export const BACK_SOUNDS = ['none', 'scene', 'word', 'both'] as const;
/** Which scene a card shows: the clearest one it has not shown lately, looking for one where its word is the only new one
 * (`best`) or without looking (`new`), or always the same. Which titles they come from is said by each source. */
export const SCENE_CHOICES = ['best', 'new', 'same'] as const;
/** The order due cards come in. */
export const STUDY_ORDERS = ['due', 'fragile', 'sure', 'hardest', 'easiest', 'common', 'random'] as const;
/** The order new words come in, when a deck learns from several places: one place and then the next, some of each one,
 * the ones our scenes say most, or any of them. */
export const NEW_WORD_ORDERS = ['list', 'turns', 'common', 'random'] as const;
/** How large the text of the cards is. */
export const TEXT_SIZES = ['small', 'normal', 'large', 'largest'] as const;
/** How fast what is heard is said, once and again. */
export const SOUND_SPEEDS = [1, 0.75] as const;
/** What a key does while reviewing. */
export const STUDY_KEYS = [
  'reveal',
  'again',
  'hard',
  'good',
  'easy',
  'undo',
  'replay',
  'word',
  'scene',
  'context',
  'edit',
  'later',
  'suspend',
  'known',
  'help',
] as const;
export type StudyKey = (typeof STUDY_KEYS)[number];
/** What dragging the card to one side answers. With two buttons, the three that pass are the same one. */
export const DRAG_ANSWERS = ['again', 'hard', 'good', 'easy', 'none'] as const;
export type DragAnswer = (typeof DRAG_ANSWERS)[number];

export interface StudyOptions {
  /** Two buttons ("Didn't know", "Knew it") or Anki's four. */
  buttons: 2 | 4;
  front: (typeof STUDY_FRONTS)[number];
  frontReading: (typeof FRONT_READINGS)[number];
  template: string;
  picture: (typeof PICTURE_PLACES)[number];
  frontSound: (typeof FRONT_SOUNDS)[number];
  backSound: (typeof BACK_SOUNDS)[number];
  /** Keeps the translation covered until asked for. */
  hideTranslation: boolean;
  /** What the answer says of the word besides its meaning: its accent, how common it is and its kanji. */
  pitch: boolean;
  rank: boolean;
  kanji: boolean;
  /** The card says how well its word is known: new, learning, young or mature. */
  standing: boolean;
  /** The dictionaries of the answer, by their id in the stack of the reader, in the order they show and whether they do.
   * Null goes as in the search. */
  dictionaries: Array<{ id: string; on: boolean }> | null;
  textSize: (typeof TEXT_SIZES)[number];
  soundSpeed: (typeof SOUND_SPEEDS)[number];
  scenes: (typeof SCENE_CHOICES)[number];
  learningSteps: number[];
  relearningSteps: number[];
  /** With nothing else left, a word in its learning minutes comes this many before its time. */
  learnAhead: number;
  order: (typeof STUDY_ORDERS)[number];
  /** Sunday first; 1 is a normal day, 0.5 a light one, 0 none. */
  weekdayLoad: number[];
  /** Reviews a day at most; 0 is all that wait. */
  maxReviews: number;
  /** Each answer to a word learned before counts for that, so one that fails counts again when it comes back. Without
   * it, each word counts once. */
  countFails: boolean;
  /** The cards of a paused source wait for it to go on. Without it, only its new words do. */
  pausedWait: boolean;
  /** No new words while more than this many reviews wait, or more than the ones that `maxReviews` lets in a `day`; 0
   * never stops them. */
  pauseNewAbove: number | 'day';
  newPlace: NewWordsPlace;
  /** Failures from which a word gets help, and again every third one after it; 0 never brings it. */
  slipAt: number;
  /** Pauses the word then. */
  slipPause: boolean;
  /** A word failed this many times in a day waits for the next one; 0 never. */
  failsToday: number;
  /** No word stays away for more days than these; 0 sets no limit. */
  longestWait: number;
  /** Follows the clock of the device in use. */
  autoTimeZone: boolean;
  /** Extra new words asked for on one study day, by the deck that brings them, with 0 for the cards of none. That day has
   * room for so many more, until its deck goes away. */
  extraNew: { day: number; decks: Record<number, number> } | null;
  /** After a break: at most this many reviews a day until what piled up is gone. */
  catchUp: { perDay: number; since: number } | null;
  /** The study day the last catch-up ended on: said that day, and a calm pace is not offered again for a week. */
  caughtUp: number | null;
  /** The study day they asked for everything that waits. The same week without the offer. */
  everything: number | null;
  /** One notice a day, at this hour of the reader's clock, when there is something to review. Whether it goes by email
   * too is in their account preferences, where the link in the email turns it off. */
  reminder: { hour: number } | null;
  /** The version of FSRS that works out their dates. The one of their weights, when they have some. */
  fsrs: FsrsVersion;
  /** Fits the scheduling weights to the reader's own answers now and then. */
  autoFit: boolean;
  newOrder: (typeof NEW_WORD_ORDERS)[number];
  /** Cards from another app show the sentence, the picture and the sound they had there, before a scene of ours. */
  own: boolean;
  /** Each button says when it would bring the card back. */
  waits: boolean;
  /** Dragging the card aside answers it, on a touch screen. */
  swipe: boolean;
  /** The same with the mouse, which then selects no text on the card by moving sideways. */
  swipeMouse: boolean;
  swipeLeft: DragAnswer;
  swipeRight: DragAnswer;
  /** A phone buzzes with each answer. */
  vibrate: boolean;
  /** The session says how long it has lasted. */
  clock: boolean;
  /** The answer shows by itself after this many seconds; 0 waits for the reader. */
  showAfter: number;
  /** A word whose answer showed that way counts as failed. */
  failUnshown: boolean;
  /** With the answer in sight, one that is not answered in this many seconds counts as failed; 0 waits. */
  failAfter: number;
  /** The session stops for a rest each time this many cards are answered; 0 never does. */
  restEvery: number;
  /** The day in rounds, from when the reader asked for it. It is over with that study day. */
  rounds: StudyRounds | null;
  /** The keys the reader changed; '' is none. */
  keys: Partial<Record<StudyKey, string>>;
  /** What the start page has below today: the days they studied, and what comes back in the next ones. */
  calendar: boolean;
  forecast: boolean;
  /** Other ways for the cards to be, for a deck to choose one. The usual one is what the settings above say. */
  profiles: CardProfile[];
  /** They have done the first steps of the start page, or put them away. */
  introduced: boolean;
}

/** What says how a card is: its design, what it shows, its scene and its sound. A profile has all of it. */
export const CARD_SETTINGS = [
  'template',
  'textSize',
  'front',
  'frontReading',
  'picture',
  'scenes',
  'hideTranslation',
  'pitch',
  'rank',
  'kanji',
  'standing',
  'dictionaries',
  'frontSound',
  'backSound',
  'soundSpeed',
] as const;
export type CardSettings = Pick<StudyOptions, (typeof CARD_SETTINGS)[number]>;

/** A way for the cards to be, with the name that the reader gave it. What it does not say goes as in the usual one. */
export interface CardProfile {
  /** When it was made, in ms. No other one ever has it, so a deck whose profile is gone goes back to the usual one. */
  id: number;
  name: string;
  look: Partial<CardSettings>;
}
export const PROFILE_LIMITS = { name: 40, count: 100 } as const;

/** The most that each of these can be. */
export const OPTION_LIMITS = {
  learnAhead: 720,
  maxReviews: 9999,
  pauseNewAbove: 9999,
  slipAt: 99,
  failsToday: 99,
  showAfter: 300,
  failAfter: 300,
  restEvery: 999,
  longestWait: 36_500,
} as const satisfies Partial<Record<keyof StudyOptions, number>>;

/** What a round leaves undone goes to all the ones after it, or to the next one. */
export const ROUND_LATE = ['spread', 'carry'] as const;
export type RoundLate = (typeof ROUND_LATE)[number];

/** The minutes that the rounds of a day take, and one of them. */
export const ROUND_LIMITS = { minutes: [15, 1_440], every: [5, 600], cards: [1, 9_999] } as const;

/** The cards of a day in rounds, one every so many minutes. */
export interface StudyRounds {
  from: number;
  until: number;
  every: number;
  /** How many cards; null is all of today's. */
  cards: number | null;
  late: RoundLate;
  /** More time, asked for with the rounds over: one more round, with all that was left. */
  extra: { from: number; until: number } | null;
}

/** How the rounds of today go. A card counts once, with its first answer of the day wherever it was given: not when it
 * comes back in its learning minutes. */
export interface StudyRoundsState {
  /** Null without any today. */
  rounds: StudyRounds | null;
  /** When each card was done since they began, in order. */
  times: number[];
  /** Cards still to do today. */
  left: number;
  /** Seconds that a card takes this reader. */
  pace: number;
  /** The ones of another day, if they were the last. */
  last: { day: number; done: number; minutes: number; every: number; late: RoundLate } | null;
  now: number;
}

/** Where scheduling weights came from: fitted to the reader's answers, brought by an import, or typed. */
export const WEIGHT_ORIGINS = ['fit', 'import', 'hand'] as const;
export type WeightOrigin = (typeof WEIGHT_ORIGINS)[number];

/** What there is of a reader for a version of FSRS. */
export interface OwnWeights {
  weights: number[] | null;
  /** Null with the usual weights. */
  weightsFrom: WeightOrigin | null;
  weightsAt: number | null;
  /** Answers there were at the last look for weights that suit this reader better, and when it was; 0 and null before
   * it. The same moment as `weightsAt` when they came out of it. */
  weightsReviews: number;
  weightsLookedAt: number | null;
}

export interface StudySettings extends OwnWeights {
  newPerDay: number;
  retention: number;
  timeZone: string;
  dayStartHour: number;
  options: StudyOptions;
  /** False until the reader answers what to study and how much. */
  started: boolean;
}

/** `weightsFrom` goes with `weights`; without it they were typed by hand. */
export type StudySettingsPatch<S extends StudySettings = StudySettings> = Partial<
  Omit<S, 'options' | 'started' | 'weightsAt' | 'weightsReviews' | 'weightsLookedAt'>
> & {
  options?: Partial<S['options']>;
};

/** `GET /v1/user/study/memory`: what there is to work out weights of their own from. */
export interface StudyMemory {
  /** Answers of theirs that count. */
  answers: number;
  /** They have asked for it, and it is not over yet. */
  asked: boolean;
}

/** Answers it takes to tell a memory from chance. */
export const ANSWERS_TO_FIT = 400;

export interface StudyCounts {
  /** Answers waiting right now, learning cards whose minutes are up included. */
  due: number;
  /** Those learning cards. */
  learning: number;
  /** Learning cards that come back later today. */
  later: number;
  /** Reviews beyond the ones of today: its part of a catch-up, or the most the reader wants in a day. */
  canWait: number;
  /** New words still allowed today and available. */
  newLeft: number;
  /** Words met for the first time today, here or in another app, without those of the deck of their Anki. */
  newDone: number;
}

/** How much of the sentences of a show or a text the reader understands, in percent. */
export interface UnderstoodShow {
  now: number;
  /** The same after its next words; null when they change nothing. */
  soon: { words: number; share: number } | null;
}

/** The settings that a deck can have its own of. The rest are the same in all of them. */
export const DECK_SETTINGS = [
  'newPerDay',
  'retention',
  'maxReviews',
  'pauseNewAbove',
  'learningSteps',
  'slipPause',
  'newOrder',
  'order',
  'profile',
  'asInAnki',
] as const;
/** What a deck decides for itself. What is not here goes as in the settings of the reader. */
export type DeckSettings = Partial<
  Pick<StudySettings, 'newPerDay' | 'retention'> &
    Pick<StudyOptions, Exclude<(typeof DECK_SETTINGS)[number], 'newPerDay' | 'retention' | 'profile' | 'asInAnki'>> & {
      /** How its cards are, by the id of the profile. Without it, as usual. */
      profile: number;
      /** False for one that came from Anki whose cards show our design, and not the one they had there. */
      asInAnki: boolean;
    }
>;

/** The profile that a deck goes by. Null is the usual one. */
export const profileOf = (options: Pick<StudyOptions, 'profiles'>, id: number | undefined): CardProfile | null =>
  // Settings that this device kept from before have none.
  options.profiles?.find((profile) => profile.id === id) ?? null;

/** The settings of a reader as one of their decks has them. */
export function settingsIn<S extends StudySettings>(
  settings: S,
  { newPerDay = settings.newPerDay, retention = settings.retention, profile, asInAnki: _, ...options }: DeckSettings,
): S {
  const look = profileOf(settings.options, profile)?.look;
  return { ...settings, newPerDay, retention, options: { ...settings.options, ...look, ...options } };
}

/** The rules that dates are worked out with, as one of the decks has them. */
export const rulesIn = <R extends Pick<StudyRules, 'retention' | 'learningSteps'>>(
  rules: R,
  { retention = rules.retention, learningSteps }: DeckSettings,
): R => ({ ...rules, retention, ...(learningSteps ? { learningSteps } : {}) });

/** The most letters of the name of a deck. */
export const DECK_NAME_LENGTH = 80;

/** Which words of a source its reader studies: every word of it, the ones it takes to understand so much of it, the ones
 * it says so many times, the most common ones of Japanese, or the first ones to come up in it. */
export const SOURCE_WORDS = ['all', 'cover', 'times', 'common', 'story'] as const;
/** Which of them go first. `usual` is the order of its kind: a show gives what opens the most of its sentences, a list
 * what our scenes say most, and a collection keeps the order it was given. `story` is as the words come up in it. */
export const SOURCE_ORDERS = ['usual', 'story', 'said', 'common', 'random'] as const;
/** Where the scenes of its cards come from, for a source with a title of its own: any title, that one alone, or any but
 * that one. */
export const SOURCE_SCENES = ['any', 'only', 'not'] as const;
/** What a word can be. Each one counts once, as what the dictionary says of it first. */
export const WORD_KINDS = [
  'noun',
  'verb',
  'adjective',
  'adverb',
  'pronoun',
  'expression',
  'conjunction',
  'interjection',
  'other',
] as const;
export type WordKind = (typeof WORD_KINDS)[number];

/** Which words of a source its reader studies, and in what order. */
export interface SourceOptions {
  what: (typeof SOURCE_WORDS)[number];
  /** The percent to understand, the times that a word is said, or the place of the last one that comes. Nothing for all
   * of them. */
  amount: number;
  /** Without the first ones: the first to come is the one after these. With `common` and `story` only. */
  skip: number;
  order: (typeof SOURCE_ORDERS)[number];
  /** Without the words that are written in kana. */
  kanjiOnly: boolean;
  /** The kinds of word that do not come. */
  without: WordKind[];
  scenes: (typeof SOURCE_SCENES)[number];
  /** Of a show: the words of the episode they are at come first, and then the ones of the next. Part of Plus. */
  byEpisode: boolean;
  /** The episode they chose, and what their AniList or MyAnimeList said then: once it says another, it decides again. */
  episode: number | null;
  listAt: number | null;
}
export const DEFAULT_SOURCE_OPTIONS: Readonly<SourceOptions> = {
  what: 'all',
  amount: 0,
  skip: 0,
  order: 'usual',
  kanjiOnly: false,
  without: [],
  scenes: 'any',
  byEpisode: false,
  episode: null,
  listAt: null,
};
/** What the options of a show do without Plus, which is what puts the words that open the most sentences first and goes
 * episode by episode: the ones it says most go first, of all of it. What the reader chose stays as it is, for when they
 * have Plus. */
export const withoutPlus = (options: SourceOptions): SourceOptions => ({
  ...options,
  ...(options.order === 'usual' ? { order: 'said' } : {}),
  byEpisode: false,
});
/** Sources a reader can have in all their decks. Who has more keeps them, and cannot add another. */
export const MAX_SOURCES = { free: 50, plus: 200 } as const;
/** What each way of choosing begins with, and the most it can be. */
export const SOURCE_AMOUNTS = {
  cover: { usual: 80, most: 100 },
  times: { usual: 3, most: 999 },
  common: { usual: 5_000, most: 99_999 },
  story: { usual: 500, most: 99_999 },
} as const satisfies Partial<Record<SourceOptions['what'], { usual: number; most: number }>>;

/** What a deck has for today: new words, the ones being learned and the reviews. */
export interface DeckNumbers {
  fresh: number;
  learning: number;
  due: number;
  minutes: number;
}

/** What to learn first, in our own order (`starter1500.json`): the words that are said most, with greetings and numbers. */
export const STARTER_LIST = 'starter-1500';
/** The words of each level of the JLPT, easiest first. */
export const JLPT_LISTS = ['jlpt-n5', 'jlpt-n4', 'jlpt-n3', 'jlpt-n2', 'jlpt-n1'] as const;
/** Words that go together. */
export const THEME_LISTS = ['onomatopoeia', 'counters'] as const;
/** Lists that decks of before can have. They are not offered any more. */
export const OLD_LISTS = ['kaishi-1500', 'core-2000', 'core-6000'] as const;
/** So are the most common words, as many as the name of the list says: `common-2000`. */
export const commonWordsOf = (list: string): number => Number(/^common-(\d+)$/.exec(list)?.[1] ?? 0);

export type StudySourceKind = 'kanji' | 'word_set' | 'episode' | 'media' | 'collection' | 'text';

/** Existing selections without a unit practise individual characters. `kana` is a course of hiragana or katakana:
 * its units in `characters`, row by row, each row followed by words of scenes that need no other kana. */
export interface KanjiSelection {
  unit?: 'word' | 'character' | 'homophones' | 'kana';
  /** Earlier groups allowed in compounds, without making them targets themselves. */
  previous?: string;
  name: string;
  characters: string;
  skill: 'writing' | 'recognition' | 'both';
}

export interface KanjiComponentHint {
  character: string;
  meaning: string | null;
}

export interface KanjiSimilarHint {
  character: string;
  meaning: string | null;
  strokes?: string[];
}

export interface HomophoneHint {
  headword: string;
  gloss: string | null;
  /** 0-based cell index in the target word where this homophone differs by one kanji, plus its stroke paths. */
  diffIndex?: number;
  diffCharacter?: string;
  strokes?: string[];
}

export interface KanjiExercise {
  /** A hiragana or katakana unit: readings are its romaji, the first one the usual. */
  kana?: boolean;
  /** Present for whole-word writing, and for a pair of kana (きゃ). In that case character is the complete spelling. */
  parts?: KanjiExercise[];
  /** Visual sub-components of a single kanji (e.g. 本 → 一, 木) for new-card primers and revealed backs. */
  components?: KanjiComponentHint[];
  /** Visually confusable kanji (e.g. 本 → 木, 末, 体) for contrast chips and writing-mistake detection. */
  similar?: KanjiSimilarHint[];
  /** Common homophones sharing this word's reading (e.g. 木 vs 気, 会う vs 合う) for disambiguation and mistake hints. */
  homophones?: HomophoneHint[];
  character: string;
  skill: Exclude<KanjiSelection['skill'], 'both'>;
  meanings: string[];
  readings: string[];
  strokes: string[];
  numbers: [number, number][];
  level: string | null;
  strokeCount: number;
}

export interface SourceName {
  kanji?: KanjiSelection;
  list?: string;
  media?: {
    publicId: string;
    slug: string | null;
    nameEn: string;
    nameJa: string;
    nameRomaji: string;
    coverUrl: string;
    category: string;
    episodes: number;
    /** Its only episode is all of it. */
    film: boolean;
  };
  episode?: number;
  collection?: { publicId: string; name: string };
  /** A subtitle, a book or a page of theirs. */
  text?: { id: number; name: string };
}

/** Where a word is studied here. */
export interface WordPlace {
  /** Its card, or the one it has in a deck of their Anki that is reviewed here. */
  card?: string;
  anki?: string;
  paused?: true;
  /** The name of its deck. */
  deck?: string;
  /** Study days until it comes back; none while it waits for its turn. */
  dueIn?: number;
}

/** The words of a source: the ones it has, the ones of those that its reader wants (`total`) and how far they are with
 * them. `mature` are the ones they learned on a card, `known` the ones they knew already, and `out` the ones they ignore or
 * took out. The rest of the total is still to go, and `left` are the ones that no card has yet. */
export interface SourceWordsView {
  all: number;
  total: number;
  known: number;
  mature: number;
  young: number;
  left: number;
  out: number;
}

/** The episodes of a show, for who studies one at a time: the one they are at, the first and the last there are, and the
 * one that follows what their list says they have watched, if it says something. */
export interface SourceEpisodes {
  now: number;
  first: number;
  last: number;
  list: number | null;
}

/** What one source of a deck gives its new words from. */
export interface StudySource extends SourceName {
  id: number;
  kind: StudySourceKind;
  /** False while it is paused. */
  active: boolean;
  /** Of the episode they are at, when it is studied by episode. */
  words: SourceWordsView;
  /** Of a show with more than one. */
  episodes?: SourceEpisodes;
  /** Of a course of kana: how many of its kana the reader reads already. Its words are not among them. */
  kana?: { learned: number; total: number };
  options: SourceOptions;
}

/** A deck as the start page shows it. */
export interface StudyDeck {
  id: number;
  name: string;
  /** What it has for today of the words that are studied here. */
  today: DeckNumbers;
  /** Its own cards, the paused ones too, and how many of them are of words that the reader knows. */
  cards: number;
  known: number;
  /** The deck of their Anki that goes in it, whose cards it has besides those. */
  anki: number | null;
  /** Some of its own came in a file from Anki with the design they had there. */
  looks: boolean;
  /** It has new words beyond the ones of today, for who asks for more of them. */
  more: boolean;
  settings: DeckSettings;
  /** In the order they give their words. */
  sources: StudySource[];
}

export type StudySourceTarget =
  | { kind: 'kanji'; kanji: KanjiSelection }
  | { kind: 'word_set'; list: string }
  | { kind: 'episode'; media: string; episode: number }
  | { kind: 'media'; media: string }
  | { kind: 'collection'; collection: string }
  | { kind: 'text'; text: number };

/** A source to add, with what is wanted of it. */
export type NewSource = StudySourceTarget & { options?: Partial<SourceOptions> };

/** How a card that came in a file from Anki looked there. The browser draws it with the templates of its kind of note, which
 * it asks for once: `GET /v1/user/study/note-types/:id`. */
export interface StudyLook {
  type: number;
  /** The number of its note in Anki, and which of the cards of that note it is, from 0. */
  note: number;
  ord: number;
  /** Its deck there, after the ones it was inside of. */
  deck: string;
  /** A `NoteText`, packed. */
  data: string;
  /** What opens its files on the card host, the same for all that came with it. */
  pass: string;
}

/** What some options leave of a source, for the reader to see before they save them. */
export interface CountedSource {
  /** Words in it, and the ones that these options leave. */
  all: number;
  total: number;
  /** Of those, the ones the reader has still to learn, and the ones they know. */
  left: number;
  known: number;
  /** The words of each kind in it, whether they come or not. */
  kinds: Record<WordKind, number>;
  /** How much of its sentences the reader understands; null for a list, and when they cannot be read now. */
  understood: number | null;
  /** What `total`, `left` and `understood` would be if the reader wanted to understand some share of it. Only of a show,
   * and only when its sentences are at hand. */
  cover?: SourceCover;
  /** Its sentences are still being read, so `total` and `left` are of all its words. It is known a moment later. */
  waiting?: true;
  episodes?: SourceEpisodes;
}
/** What each share of a show asks for, so that a page can show any of them without asking again. */
export interface SourceCover {
  /** The share that the reader understands now. */
  now: number;
  /** The words for each share, from 0 to 100, and the ones of them that are still to learn. */
  total: number[];
  left: number[];
}
/** The same for several of them together, where a word that two have counts once. */
export interface CountedSources {
  sources: CountedSource[];
  total: number;
  left: number;
}

export interface StudySummary {
  /** The reader's study day, as a number of days. */
  day: number;
  /** They have Plus. */
  plus: boolean;
  counts: StudyCounts;
  minutes: number;
  /** How fast they answer, which the minutes come from. */
  pace: StudyPace;
  /** The reviews that piled up, when they are many more than usual and the reader has not picked a pace for them. */
  behind: { waiting: number } | null;
  decks: StudyDeck[];
  /** Words saved by hand that wait for their first review. */
  saved: number;
  /** There are new words that no day has taken yet, for who asks for more. */
  more: boolean;
  /** What the new words of today wait for, when some deck holds them: that its reviews fit in a `day`, or that there are
   * `fewer`. */
  newWait: 'day' | 'fewer' | null;
  /** Of the new words left today, the ones that the reader asked for on top of the usual ones. */
  extraLeft: number;
  /** What was done on this study day, here or in another app, and in the decks of their Anki. */
  today: { answers: number; words: number; seconds: number };
  /** Reviews that come back tomorrow, and new words there will be with them. */
  tomorrow: { due: number; fresh: number };
  /** The reviews of tomorrow that can be brought forward. */
  ahead: number;
  /** When the next card comes back, with nothing waiting now. */
  nextDueAt: number | null;
  /** Cards in total, paused ones too: an empty account is one without any. */
  cards: number;
  /** Words the reader knows, from here or from anywhere else. */
  known: number;
  /** The study day of their first answer, null before it. */
  since: number | null;
}

/** New words to ask for in one go, on top of the ones of today. */
export const MORE_WORDS = [5, 10, 20] as const;

/** What waits for a reader today, in the few numbers that the rest of the site shows. */
export interface StudyGlance {
  /** Null when so much piled up that a total would only scare. */
  minutes: number | null;
  /** Answers and new words, in Nadeshiko and in the deck of their Anki. */
  due: number;
  fresh: number;
  /** Words done on this study day, as the start page counts them. */
  done: number;
}

export interface SavedAnswer {
  clientId: string;
  key: string;
  /** `duplicate`: already here, counted once. `unknown`: no such word, or a card with no room for more answers, so
   * there is nothing to schedule. */
  status: 'saved' | 'duplicate' | 'unknown';
  schedule: StudySchedule | null;
}

/** A word of one sentence, for choosing which ones to study. */
export interface SentenceWord {
  wordId: number;
  headword: string;
  reading: string | null;
  furigana: Array<{ text: string; ruby?: string }> | null;
  gloss: string | null;
  /** Where the sentence says it first. */
  b: number;
  e: number;
  known: boolean;
  /** The card's key, when the reader already studies it. A paused word has none: choosing it brings it back. */
  key: string | null;
}

export interface ExportedReview {
  id: string;
  at: number;
  /** 1 to 4; 0 is a card started over, with the days it started with in `interval`. */
  rating: number;
  /** What it gave: days when positive, seconds when negative. */
  interval: number;
  ms: number;
  /** State before the answer: 0 new, 1 learning, 2 review, 3 relearning. */
  state: number;
  segment: string | null;
  origin: string;
}

/** What a reader can do to cards, one or many at a time. Each has its opposite, so all of them can be undone: `unmark`
 * takes back `known` and `ignore`, and `today` takes back `later`, which leaves a card for the next study day. A
 * `restart` is undone by the ids it answers with. */
export const CARD_ACTIONS = [
  'suspend',
  'resume',
  'remove',
  'restore',
  'known',
  'ignore',
  'unmark',
  'restart',
  'later',
  'today',
] as const;
export type CardAction = (typeof CARD_ACTIONS)[number];
/** Cards one request can change. */
export const CARDS_PER_REQUEST = 500;
/** Cards a session request may say are already in hand. The review page slices to this; the API truncates to it. */
export const STUDY_SESSION_MAX_HELD = 200;

/** Where a card stands. Each is in exactly one of these; `next` are the words of the decks that have none yet. A `known` one
 * does not come back because the reader said that they know its word. */
export type CardStanding = 'next' | 'new' | 'learning' | 'young' | 'mature' | 'known' | 'paused' | 'removed';
/** What a list shows: everything but the removed ones, the ones of today, or one standing. */
export const CARD_FILTERS = [
  'all',
  'due',
  'next',
  'new',
  'learning',
  'young',
  'mature',
  'known',
  'paused',
  'removed',
] as const satisfies ReadonlyArray<CardStanding | 'all' | 'due'>;
export type CardFilter = (typeof CARD_FILTERS)[number];

/** What else a card can be: one that keeps being forgotten. */
export const CARD_MARKS = ['slipping'] as const;
export type CardMark = (typeof CARD_MARKS)[number];

/** Where a card was added from, as the list of them tells it. */
export const CARD_ORIGINS = ['scene', 'word', 'list', 'import', 'anki'] as const;
export type CardOrigin = (typeof CARD_ORIGINS)[number];

/** The orders of a list. Each of them can also go the other way. */
export const CARD_SORTS = ['due', 'reading', 'reviewed', 'added', 'common', 'weakest', 'hardest', 'lapses'] as const;
export type CardSort = (typeof CARD_SORTS)[number];

export const CARDS_PER_PAGE = 50;
/** Keys "select all" gives at most. */
export const MAX_LISTED_KEYS = 10_000;

export interface ListedCard {
  /** One of the deck of their Anki has another: `anki:` and its number there. */
  key: string;
  headword: string;
  reading: string | null;
  furigana: Array<{ text: string; ruby?: string }> | null;
  /** The reader's own, or the dictionary's. */
  meaning: string | null;
  /** The id of its deck, or null for one that is in none. */
  deck: number | null;
  standing: CardStanding;
  /** It keeps being forgotten. */
  slipping: boolean;
  lapses: number;
  /** Study days until it comes back, 0 for today; null when it does not come back by itself or is still new. A new one
   * left for tomorrow has 1. */
  dueIn: number | null;
}

/** A page of the reader's cards, with how many there are of what they look for. */
export interface CardPage {
  cards: ListedCard[];
  total: number;
  /** How many of them can be changed here. Those of their Anki can't. */
  own: number;
  /** With the mark and the origin that are asked for, which the words to come and the removed cards do without. */
  counts: Record<CardFilter, number>;
  marks: Record<CardMark, number>;
  origins: Record<CardOrigin, number>;
  /** How many there are in each deck, whatever the filter. */
  decks: Array<{ deck: number; cards: number }>;
}

/** How likely the reader was to remember a card, from its first answer to a while from now. */
export interface CardMemory {
  /** The chance that they want their cards to come back with, 0 to 1. */
  goal: number;
  /** The moment of the curve where what has been ends. */
  now: number;
  /** The moment and the chance, 0 to 1. There are two of the moment of an answer: before it and after it. */
  curve: Array<[at: number, recall: number]>;
}

/** An answer to a card, as its history shows it. */
export type CardReview = Pick<ExportedReview, 'id' | 'at' | 'rating' | 'interval' | 'ms' | 'origin'>;

/** A card of the deck of their Anki. It can only be changed there. */
export interface AnkiCardDetail extends Omit<ListedCard, 'deck'> {
  schedule: StudySchedule;
  /** As for a card from here (`CardDetail` in `services/study/browse.ts`): how likely they are to remember it today, the same
   * since its first answer, and its place among the new ones, which is the number that Anki gives it. */
  recall: number | null;
  memory: CardMemory | null;
  position: number | null;
  addedAt: number;
  /** The oldest first, with the ones given here that are not there yet. */
  reviews: CardReview[];
  /** As it looks there. Null for one that will not come these days, which is only in Anki. */
  drawn: AnkiDrawnCards | null;
  /** The card they also have here of its word, which waits while that one goes on. */
  own: string | null;
}

/** How far back the statistics look, and how far ahead: days, or everything. A year is of whole weeks, for its points to be
 * alike. */
export const STATS_RANGES = [30, 90, 364, 'all'] as const;
export type StatsRange = (typeof STATS_RANGES)[number];

/** Points that a chart has at most: as many as can be told apart in half a page, or on a phone. */
const MAX_POINTS = 30;
const SPANS = [1, 2, 3, 7, 14, 28, 56, 91, 182, 364];

/** How many days each point of a chart stands for, and how many points it takes to have all of these. */
export function pointsFor(days: number): { span: number; points: number } {
  const span = SPANS.find((one) => days <= one * MAX_POINTS) ?? Math.ceil(days / MAX_POINTS);
  return { span, points: Math.max(1, Math.ceil(days / span)) };
}

/** Cards that came back, and how many of them the reader still knew. */
export interface Rate {
  asked: number;
  remembered: number;
}

/** A range as the charts show it. Each of their points stands for `span` days, from its `day` on, and the last one ends
 * today. Days are study days: whole numbers, counted from 1970-01-01. */
export interface Charted {
  range: StatsRange;
  span: number;
}

/** What an answer was, by where its card stood before it: in its first steps, failed and learned again, or on its way back
 * after days, before three weeks between reviews and from there on. */
export const ANSWER_KINDS = ['learning', 'relearning', 'young', 'mature'] as const;
export type AnswerKind = (typeof ANSWER_KINDS)[number];
export type ByKind = Record<AnswerKind, number>;

/** The kinds that the buttons are counted for. What is learned again is learned. */
export const BUTTON_KINDS = ['learning', 'young', 'mature'] as const;

/** How many of the answers were each button, from Again to Easy. */
export type ByButton = [again: number, hard: number, good: number, easy: number];

/** `GET /v1/user/study/stats`: what the answers of a range add up to. */
export interface StudyStats extends Charted {
  day: number;
  /** Days with answers. */
  studied: number;
  /** The answers that say how long they took, and the minutes that all of them add up to. Some that come from another app
   * do not say it. */
  timed: { answers: number; minutes: number };
  points: Array<{ day: number; answers: ByKind; minutes: ByKind }>;
  /** The answers of each hour of the clock, from midnight, and how many of them were right. */
  hours: Array<[answers: number, right: number]>;
  buttons: Record<(typeof BUTTON_KINDS)[number], ByButton>;
}

/** Where a card stands, as Anki counts them, with the ones that the reader said they know apart from the mature. */
export const CARD_COUNTS = ['new', 'learning', 'relearning', 'young', 'mature', 'known', 'paused', 'buried'] as const;
export type CardCount = (typeof CARD_COUNTS)[number];

/** So many cards at each number of days, from the fewest on. */
export type Spread = Array<[days: number, cards: number]>;

/** `GET /v1/user/study/stats/cards`: what the cards are like now, and when they come back. */
export interface CardStats {
  day: number;
  counts: Record<CardCount, number>;
  /** The ones that have a date, by the days that are left. Below zero, they are late. */
  due: Spread;
  /** Reviews that they ask for in a day, on average. */
  load: number;
  /** Days since they were added, between their reviews, and until the reader would remember nine of ten. */
  added: Spread;
  intervals: Spread;
  stability: Spread;
  /** Cards at each percent, from 0 to 99, where the last one has the ones at 100 too. */
  difficulty: number[];
  recall: number[];
}

/** The times that the memory of a reader is told of. All of them end today, but for yesterday. */
export const MEMORY_TIMES = ['today', 'yesterday', 'week', 'month', 'year', 'all'] as const;
export type MemoryTime = (typeof MEMORY_TIMES)[number];
export interface Remembered {
  young: Rate;
  mature: Rate;
}

/** `GET /v1/user/study/stats/history`: every day of the reader. */
export interface StudyHistory {
  day: number;
  /** The study day of their first answer, null before it. */
  since: number | null;
  /** Days in a row with answers, up to today or, while today has none, to yesterday. A day of rest does not break it. */
  streak: number;
  /** The days with answers, the oldest first. */
  days: Array<[day: number, answers: number]>;
  /** How much of what comes back they want to remember, 0 to 1, and how much they did. */
  target: number;
  memory: Record<MemoryTime, Remembered>;
  today: {
    answers: number;
    seconds: number;
    again: number;
    kinds: ByKind;
    /** Of the mature ones, how many were right. */
    right: number;
  };
}

/** `GET /v1/user/study/stats/calendar`: the days of the last year, and what comes in the next ones. */
export interface StudyCalendar extends Pick<StudyHistory, 'day' | 'since' | 'streak' | 'days'> {
  coming: Array<{ day: number; due: number }>;
}

/** `GET /v1/user/study?home=1`: all that the start page shows. What saves something done to a card answers with it too, as
 * it is after that, when its body has `home`. */
export interface StudyHome {
  settings: StudySettings;
  summary: StudySummary;
  /** Null for who wants none of its charts there. */
  calendar: StudyCalendar | null;
  anki: AnkiDeckState;
}

/** How many words were known at the end of the day before the range, and every `span` days from there on. */
export interface WordsKnown extends Charted {
  points: Array<{ day: number; known: number }>;
}

/** One answer as the history shows it. */
export interface GivenAnswer extends Pick<ListedCard, 'key' | 'headword' | 'reading' | 'furigana' | 'meaning'> {
  id: string;
  at: number;
  /** The study day it is of. */
  day: number;
  rating: number;
  /** Where it was given: `web`, `anki` or `import`. */
  origin: string;
  /** How its card is going now. */
  standing: CardStanding;
}

/** What was answered on a study day, whatever part of it is on the page. */
export interface AnsweredDay {
  day: number;
  answers: number;
  failed: number;
  minutes: number;
}

export interface AnswerPage {
  answers: GivenAnswer[];
  /** Whether there are older ones. */
  more: boolean;
  /** The study day it is now. */
  today: number;
  /** The days of these answers. None while the list is narrowed to some of them. */
  days: AnsweredDay[];
}

export interface CatchUpChoice {
  perDay: number;
  minutes: number;
  /** The study day everything is expected to fit in a day again. Null when it is too far to say. */
  doneBy: number | null;
}

export interface CatchUpPlan {
  waiting: number;
  /** Reviews in a usual day of this reader, null without a history. */
  usual: number | null;
  /** Slowest first. While they catch up, the pace they have is one of them. */
  choices: CatchUpChoice[];
}

export interface MovedDates {
  /** Cards that will come up on another day. */
  moved: number;
  /** Cards with a date. */
  cards: number;
  /** Reviews waiting per study day, from today on, before and after. What is overdue counts today. */
  before: number[];
  after: number[];
}

/** How the daily reminder stands. Its hour is in the study settings. */
export interface ReminderState {
  /** Where it reaches the reader: the notification centre, and email. */
  site: boolean;
  email: boolean;
  /** Whether they take any of the emails they can choose. */
  emails: boolean;
  /** It stopped after three without an answer, until they study again. */
  quiet: boolean;
}

/** Which words to hear: the ones of the last day they studied, the ones they failed that day, the ones that come back
 * tomorrow, or the ones they keep forgetting. */
export const LISTEN_WORDS = ['today', 'missed', 'tomorrow', 'slipping'] as const;
export type ListenWords = (typeof LISTEN_WORDS)[number];
/** Words one list brings: half an hour with every scene twice. */
export const MOST_WORDS = 60;

/** New words of a day before what the reader asks for besides. A day set to "None" in Easy days has none. */
export const dailyNew = (
  { newPerDay, options }: Pick<StudySettings, 'newPerDay'> & { options: Pick<StudyOptions, 'weekdayLoad'> },
  day: number,
): number => (options.weekdayLoad[studyWeekday(day)] === 0 ? 0 : newPerDay);
