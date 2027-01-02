import type { Media, MediaSummary } from '@brigadasos/nadeshiko-sdk';
import {
  type CardsLeft,
  parseStudyCardKey,
  type StudyRating,
  type StudyRules,
  type StudySchedule,
} from '@brigadasos/nadeshiko-shared/study';
import { studyDayOf } from '@brigadasos/nadeshiko-shared/studyDay';
import type { ImportedLook, ImportedNoteType, ImportedScene } from '@brigadasos/nadeshiko-shared/studyImport';
import type { AnnotatedSegment, SearchResult } from '~/types/search';
import type { DrawnCard } from '~/utils/cardFrame';
import { sendChange, sendDeed } from '~/utils/studyChanges';
import type { MatchSpan, SlimToken } from '~/utils/tokenEnrichment';
import type { DictionaryWord } from '~/utils/wordCard';
import type {
  CardAction,
  CountedSources,
  DeckSettings,
  ExportedReview,
  NewSource,
  SavedAnswer,
  SentenceWord,
  SourceName,
  SourceOptions,
  StudyCounts,
  StudyGlance,
  StudyHome,
  StudyLook,
  StudyMemory,
  StudyOptions,
  StudySettings,
  StudySettingsPatch,
  StudySourceTarget,
  StudySummary,
} from '@brigadasos/nadeshiko-shared/studyApi';

export type {
  CardAction,
  CountedSource,
  CountedSources,
  DeckNumbers,
  DeckSettings,
  ExportedReview,
  NewSource,
  SavedAnswer,
  SentenceWord,
  SourceName,
  SourceOptions,
  StudyCounts,
  StudyDeck,
  StudyGlance,
  StudyKey,
  StudyMemory,
  StudyOptions,
  StudySettings,
  StudySettingsPatch,
  StudySource,
  StudySourceTarget,
  StudySummary,
  WordKind,
} from '@brigadasos/nadeshiko-shared/studyApi';

/** The study area's API (`/v1/user/study`, task 73): its shapes and its calls. */

export interface StudyScene {
  segment: AnnotatedSegment;
  media: Media;
  /** Which tokens of the sentence are the word. */
  wordTokens: number[];
  /** Other words of the sentence the reader does not know. */
  unknown: number;
}

/** What a card had in the app it came from. It takes the place of a scene of ours. */
export interface OwnScene {
  /** Null when it had none. */
  sentence: { content: string; tokens: SlimToken[] | null; wordTokens: number[] } | null;
  translation: string | null;
  /** The addresses of its files. */
  picture: string | null;
  sound: string | null;
}

export interface StudyCard {
  kanji?: import('@brigadasos/nadeshiko-shared/studyApi').KanjiExercise;
  /** `wordId:reading:kind`, `kanji:character:skill`, `kana:unit:skill` or, of a note from Anki, `note:number.place`. */
  key: string;
  /** The deck it is in, or the one it goes to with its first answer. Null for one that is in none. */
  deck: number | null;
  /** The source that gave its word. Null for one that the reader saved. */
  source: number | null;
  schedule: StudySchedule;
  word: DictionaryWord;
  /** None while it shows `own`, or when no scene has the word. */
  scene: StudyScene | null;
  own?: OwnScene | null;
  /** How it looked in Anki, for one that came from there in a file and looks so here. */
  look?: StudyLook | null;
  /** The same once it is drawn. A card with this shows nothing of ours. */
  drawn?: DrawnCard;
  /** The word said alone, when the reader brought that too. */
  wordSound?: string | null;
  /** Another common word is written the same, so the front shows the sentence too. */
  ambiguous: boolean;
  /** It was failed once more, and it is one of those that do not stick: the page offers help with it. */
  slipping: boolean;
  /** Times it has been failed today. */
  failed: number;
  pinned: boolean;
  /** The reader's own meaning, shown instead of the dictionary's. */
  meaning: string | null;
  note: string | null;
  /** From the ones this device keeps, dealt without the server. */
  kept?: true;
}

/** Whether it is of no word: one that came from Anki, and has only what its note says there. */
export const isOfNoWord = ({ key }: Pick<StudyCard, 'key'>): boolean => parseStudyCardKey(key)?.kind === 'card';

/** What our own card takes from them. */
export type CardLook = Pick<
  StudyOptions,
  | 'front'
  | 'frontReading'
  | 'picture'
  | 'hideTranslation'
  | 'pitch'
  | 'rank'
  | 'kanji'
  | 'standing'
  | 'dictionaries'
  | 'textSize'
  | 'soundSpeed'
>;
/** The card with nothing hidden, away from a review. */
export const OPEN_LOOK: CardLook = {
  front: 'word',
  frontReading: 'never',
  picture: 'back',
  hideTranslation: false,
  pitch: true,
  rank: false,
  kanji: false,
  standing: false,
  dictionaries: null,
  textSize: 'normal',
  soundSpeed: 1,
};

/** What a source would be added as. Null for one that is not there any more. */
export function targetOf({ kanji, list, media, episode, collection, text }: SourceName): StudySourceTarget | null {
  if (kanji)
    return {
      kind: 'kanji',
      kanji: {
        name: kanji.name,
        characters: kanji.characters,
        skill: kanji.skill,
        ...((kanji.unit === 'word' || kanji.unit === 'homophones' || kanji.unit === 'kana') && {
          unit: kanji.unit,
          ...(kanji.previous !== undefined && { previous: kanji.previous }),
        }),
      },
    };
  if (list) return { kind: 'word_set', list };
  if (collection) return { kind: 'collection', collection: collection.publicId };
  if (text) return { kind: 'text', text: text.id };
  if (!media) return null;
  return episode === undefined
    ? { kind: 'media', media: media.publicId }
    : { kind: 'episode', media: media.publicId, episode };
}
/** The same thing has the same one, whichever deck it is in. */
export const sourceKey = (source: SourceName): string => JSON.stringify(targetOf(source));

/** A show of the catalog, as a source has it. */
export const sourceOfShow = (
  { publicId, slug, nameEn, nameJa, nameRomaji, coverUrl, category, airingFormat, episodeCount = 0 }: MediaSummary,
  episode?: number,
): SourceName => ({
  media: {
    publicId,
    slug,
    nameEn,
    nameJa,
    nameRomaji,
    coverUrl,
    category,
    episodes: episodeCount,
    film: airingFormat === 'MOVIE' && episodeCount === 1,
  },
  ...(episode === undefined ? {} : { episode }),
});

export interface StudySession {
  cards: StudyCard[];
  /** Not with the words of an episode. */
  counts?: StudyCounts;
  /** Cards for today that would come after these. */
  more: number;
  moreByKind: CardsLeft;
  /** Cards of today that are done, and the new words that wait for the reviews. Not with the words of an episode. */
  done?: number;
  newLater?: number;
  /** What a page has beforehand, so that nobody waits for it: new words beyond the ones of today, for the places of those
   * that go without an answer, and the first of `newLater`, with the last of the reviews. Not without the server. */
  reserve?: StudyCard[];
  soon?: StudyCard[];
  /** For each deck that counts its answers, how many to words learned before today still takes, and its reviews that come
   * after these cards. */
  rooms?: Record<number, { free: number; more: number }>;
  /** What each deck decides for itself, where it is not all as in the settings. */
  decks: Array<{ id: number; settings: DeckSettings }>;
  /** Reviews already waiting on each study day, to place new intervals on quiet ones. */
  load: Array<[number, number]>;
  settings: StudySettings;
  rules: StudyRules;
  today: number;
  now: number;
}

/** The cards of the next days, for a device that keeps them. */
export interface StudyAhead {
  /** What each study day has room for in each deck: reviews, or their answers when each one counts, for the decks that do
   * not take all of them; and new words. The reviews under 0 are for all the decks together, and its new words those of
   * none. */
  days: Array<{ day: number; rooms: Record<number, number>; fresh: Record<number, number> }>;
  /** In the order they would come, each with the study day it can be shown from. */
  cards: Array<StudyCard & { day: number }>;
  decks: StudySession['decks'];
  /** Cards of `today` that were done, by deck; under 0, the ones of none. A plan kept from before does not say. */
  done?: Record<number, number>;
  load: Array<[number, number]>;
  settings: StudySettings;
  rules: StudyRules;
  today: number;
  now: number;
}

export interface StudyAnswer {
  clientId: string;
  key: string;
  rating: StudyRating;
  reviewedAt: number;
  durationMs: number;
  segment: string | null;
  /** Where a word answered for the first time goes, and the source that gave it. */
  deck?: number | null;
  source?: number | null;
}
/** The same for whatever else can give a word its card. */
interface CardPlace {
  deck?: number | null;
  source?: number | null;
}

/** What the reader did to a card in place of answering it. It waits among their answers: which came first counts. */
export interface StudyAct extends CardPlace {
  clientId: string;
  key: string;
  reviewedAt: number;
  action: CardAction;
}
export const isAct = (one: StudyAnswer | StudyAct): one is StudyAct => 'action' in one;

/** A word to study, with the scene it was found in when there is one. */
export interface NewStudyWord {
  wordId: number;
  reading?: string | null;
  segment?: string | null;
}

export type StudyOrigin = 'word' | 'scene' | 'episode' | 'collection' | 'list';

export interface ExportedCard {
  key: string;
  word: string;
  /** The name of its deck. */
  deck: string | null;
  schedule: StudySchedule;
  suspended: boolean;
  addedAt: number;
  addedFrom: string;
  segment: string | null;
  pinned: boolean;
  meaning: string | null;
  note: string | null;
  reviews: ExportedReview[];
  /** What it had in the app it came from, as an import brings it. */
  own?: ImportedScene;
  /** How it looked in Anki, for whoever asked for it: `type` is the number that its kind of note has here. */
  look?: ImportedLook;
  content?: Pick<StudyCard, 'word' | 'scene' | 'own' | 'wordSound' | 'ambiguous' | 'kanji'>;
}

export interface StudyExportPage {
  cards: ExportedCard[];
  /** Where the next page starts; null after the last one. */
  next: string | null;
  /** With the first page only. */
  total?: number;
  settings?: StudySettings;
  rules?: StudyRules;
  decks?: unknown[];
}

/** What takes an action back; a restart is undone by its id, as an answer is. */
export const OPPOSITE_ACTION: Partial<Record<CardAction, CardAction>> = {
  suspend: 'resume',
  remove: 'restore',
  known: 'unmark',
  ignore: 'unmark',
  later: 'today',
};
/** Whether it takes its card out of a session. The others take one of these back. */
export const putsAway = (action: CardAction): boolean => action === 'restart' || action in OPPOSITE_ACTION;

export const STUDY_API = '/v1/user/study';
/** A connection that hangs counts as lost after this long. What was asked for may have been done all the same. */
const TIMEOUT_MS = 20_000;

export const deviceTimeZone = (): string => Intl.DateTimeFormat('en').resolvedOptions().timeZone;

/** The cards that were not coming up before an action, by why: paused by hand, or because the reader knows their words or
 * does not want them. */
export type RestingCards = Record<'paused' | 'known' | 'ignored', string[]>;

/** What a deck decides for itself from now on. Null goes back to what the settings of the reader say. */
export type DeckSettingsPatch = { [K in keyof DeckSettings]?: DeckSettings[K] | null };

/** `reader` is the account a page belongs to: the server refuses it when someone else has signed in since. */
export const studyApi = {
  waiting: () =>
    $fetch<{ waiting: StudyGlance | null }>(`${STUDY_API}/waiting`, { query: { timeZone: deviceTimeZone() } }),
  overview: () =>
    $fetch<{ settings: StudySettings; summary: StudySummary }>(STUDY_API, { query: { timeZone: deviceTimeZone() } }),
  /** All that the start page shows, in one go. */
  home: () => $fetch<StudyHome>(STUDY_API, { query: { home: 1, timeZone: deviceTimeZone() }, timeout: TIMEOUT_MS }),
  /** `decks` are the ones of the cards in `have`, one for each, and `apart` the cards that the page has too and take no
   * place of today. `limit` is how many it wants, with the ones to have beforehand. `ahead` is the study day the reader
   * asked for tomorrow's reviews on, which come along until that day is over. `deck` leaves the cards of one deck. */
  session: (
    held: {
      have: string[];
      decks: Array<number | null>;
      apart?: string[];
      limit?: number;
      reserve?: number;
      soon?: number;
    },
    locale: 'en' | 'es',
    reader: number,
    { ahead, deck, timeout = TIMEOUT_MS }: { ahead?: number; deck?: number; timeout?: number } = {},
  ) =>
    $fetch<StudySession>(`${STUDY_API}/session`, {
      method: 'POST',
      body: { ...held, locale, timeZone: deviceTimeZone(), reader, ahead, deck },
      timeout,
    }),
  /** The cards of the next days, whole, to keep on this device. */
  ahead: (locale: 'en' | 'es', reader: number) =>
    $fetch<StudyAhead>(`${STUDY_API}/ahead`, {
      method: 'POST',
      body: { locale, timeZone: deviceTimeZone(), reader },
      timeout: TIMEOUT_MS,
    }),
  /** The templates of a kind of note, which never change. */
  noteType: (id: number) => $fetch<ImportedNoteType>(`${STUDY_API}/note-types/${id}`, { timeout: TIMEOUT_MS }),
  /** One of the reader's cards, to see a design on it. */
  sample: (locale: 'en' | 'es') => $fetch<{ card: StudyCard | null }>(`${STUDY_API}/sample`, { query: { locale } }),
  reviews: (reviews: StudyAnswer[], reader: number) =>
    sendDeed<{ results: SavedAnswer[] }>(
      `${STUDY_API}/reviews`,
      { reviews, reader },
      // It outlives the page, which they may have just closed.
      { keepalive: true, retry: 0, timeout: TIMEOUT_MS },
    ),
  undo: (clientId: string, reader: number) =>
    sendDeed<{ undone: { key: string; schedule: StudySchedule } | null }>(
      `${STUDY_API}/undo`,
      { clientId, reader },
      { retry: 0, timeout: TIMEOUT_MS },
    ),
  finish: (reader: number) =>
    $fetch<{ summary: StudySummary }>(`${STUDY_API}/finish`, {
      method: 'POST',
      body: { timeZone: deviceTimeZone(), reader },
      timeout: TIMEOUT_MS,
      // A busy server refuses it for a moment, and asking twice does no harm.
      retry: 1,
      retryDelay: 1_000,
    }),
  settings: (patch: StudySettingsPatch, reader: number) =>
    sendChange<{ settings: StudySettings }>(`${STUDY_API}/settings`, { method: 'PATCH', body: { ...patch, reader } }),
  memory: () => $fetch<StudyMemory>(`${STUDY_API}/memory`, { timeout: TIMEOUT_MS }),
  /** Looks for weights that suit them better, without waiting for the next round. */
  fit: (reader: number) =>
    sendChange<StudyMemory>(`${STUDY_API}/memory`, { method: 'POST', body: { reader }, retry: 0, timeout: TIMEOUT_MS }),
  /** Lets more new words in today, from the first decks that have them or from one. Asking twice would let in twice as
   * many. */
  moreWords: (count: number, reader: number, deck?: number) =>
    sendChange<{ settings: StudySettings }>(`${STUDY_API}/more`, {
      method: 'POST',
      body: { count, deck, timeZone: deviceTimeZone(), reader },
      retry: 0,
      timeout: TIMEOUT_MS,
    }),
  createDeck: (deck: { name: string; sources?: NewSource[]; settings?: DeckSettings }, reader: number) =>
    sendChange<{ id: number }>(`${STUDY_API}/decks`, { method: 'POST', body: { ...deck, reader } }),
  updateDeck: (id: number, change: { name?: string; settings?: DeckSettingsPatch }) =>
    sendChange(`${STUDY_API}/decks/${id}`, { method: 'PATCH', body: change }),
  orderDecks: (ids: number[]) => sendChange(`${STUDY_API}/decks`, { method: 'PUT', body: { ids } }),
  /** `moveTo` is the deck for its cards; without it they stop. `lose` accepts that the answers that are not in Anki yet
   * never get there, and `forget` clears its history too. `anki` is the deck of their Anki that it had, to have it back with. */
  deleteDeck: (id: number, how: { moveTo?: number | null; lose?: boolean; forget?: boolean; forgetKnown?: boolean }) =>
    sendChange<{ anki: string | null }>(`${STUDY_API}/decks/${id}`, { method: 'DELETE', body: how }),
  restoreDeck: (id: number, anki: string | null) =>
    sendChange(`${STUDY_API}/decks/${id}/restore`, { method: 'POST', body: { anki } }),
  /** Clears the history, until it is brought back with `at`. */
  forgetHistory: (reader: number) =>
    sendChange<{ at: number }>(`${STUDY_API}/history`, { method: 'DELETE', body: { reader } }),
  restoreHistory: (at: number, reader: number) =>
    sendChange(`${STUDY_API}/history/restore`, { method: 'POST', body: { at, reader } }),
  addSources: (deck: number, sources: NewSource[], reader: number) =>
    sendChange<{ ids: number[] }>(`${STUDY_API}/decks/${deck}/sources`, { method: 'POST', body: { sources, reader } }),
  orderSources: (deck: number, ids: number[]) =>
    sendChange(`${STUDY_API}/decks/${deck}/sources`, { method: 'PUT', body: { ids } }),
  /** What some sources would give with these options, saved or not. */
  countSources: (sources: NewSource[], signal?: AbortSignal) =>
    $fetch<CountedSources>(`${STUDY_API}/sources/count`, { method: 'POST', body: { sources }, signal }),
  /** The options that are not in `options` go as they are at first. */
  updateSource: (
    id: number,
    change: { active?: boolean; options?: Partial<SourceOptions>; skill?: 'recognition' | 'both' },
  ) => sendChange(`${STUDY_API}/sources/${id}`, { method: 'PATCH', body: change }),
  removeSource: (id: number) => sendChange(`${STUDY_API}/sources/${id}`, { method: 'DELETE' }),
  restoreSource: (id: number) => sendChange(`${STUDY_API}/sources/${id}/restore`, { method: 'POST' }),
  /** The words of one sentence worth a card. */
  sentence: (segment: string, locale: 'en' | 'es') =>
    $fetch<{ words: SentenceWord[] }>(`${STUDY_API}/sentence`, { query: { segment, locale } }),
  /** Without a `deck` they go to the one that the last ones went to, or to the first one that the reader has. With none, one
   * is made with this `name`. `paused` are the cards that were paused and come back with this, and `marks` what the reader
   * had said of the words, which it takes back. */
  add: (words: NewStudyWord[], from: StudyOrigin, reader: number, into: { deck?: number; name?: string } = {}) =>
    sendChange<{
      cards: Array<{ wordId: number; key: string; added: boolean }>;
      paused: string[];
      marks: Array<{ wordId: number; state: 'known' | 'ignored' }>;
      deck: { id: number; name: string };
    }>(`${STUDY_API}/cards`, { method: 'POST', body: { words, from, reader, ...into } }),
  /** Moves cards to another deck. `before` is where they were. */
  changeDeck: (keys: string[], deck: number, reader: number) =>
    sendChange<{ cards: number; before: Array<{ deck: number | null; keys: string[] }> }>(`${STUDY_API}/cards/deck`, {
      method: 'POST',
      body: { keys, deck, reader },
    }),
  /** With the cards that were resting already. A word of a session gets its card with this, in its deck; `existing` makes
   * none, for a list that can be behind. `at` is when it was done, and `undoneBy` the id that undoes a restart, for a
   * session that went on before it was saved. */
  act: (
    action: CardAction,
    keys: string[],
    reader: number,
    { existing, deck, source, at, undoneBy }: { existing?: boolean; at?: number; undoneBy?: string } & CardPlace = {},
  ) =>
    sendDeed<{ cards: number; undo: string[] } & RestingCards>(
      `${STUDY_API}/cards/actions`,
      { action, keys, reader, existing, deck: deck ?? undefined, source: source ?? undefined, at, undoneBy },
      { timeout: TIMEOUT_MS },
    ),
  edit: (
    key: string,
    change: { meaning?: string | null; note?: string | null; segment?: string; pinned?: boolean; own?: boolean },
    reader: number,
    { existing, deck, source }: { existing?: boolean } & CardPlace = {},
  ) =>
    sendChange(`${STUDY_API}/cards`, {
      method: 'PATCH',
      body: { key, ...change, reader, existing, deck: deck ?? undefined, source: source ?? undefined },
    }),
  /** `content` is what they show here, and `looks` how they looked in Anki. */
  exportPage: (after: string, of: 'content' | 'looks', locale: 'en' | 'es', signal?: AbortSignal) =>
    $fetch<StudyExportPage>(`${STUDY_API}/export`, {
      query: { after, locale, [of]: 1 },
      signal,
      retry: 2,
      retryDelay: 1000,
    }),
  /** `deck` and `source` are the ones of the card, which may want its scenes from some titles. */
  scenes: (key: string, exclude: string[], seed: number, { deck, source }: CardPlace) =>
    $fetch<{ scenes: StudyScene[]; parts?: import('@brigadasos/nadeshiko-shared/studyApi').KanjiExercise[] }>(
      `${STUDY_API}/scenes`,
      {
        method: 'POST',
        body: { key, exclude, seed, deck, source: source ?? undefined },
        timeout: TIMEOUT_MS,
      },
    ),
};

/** Whether these numbers are of the study day that it is now. */
export const isOfToday = ({ day }: Pick<StudySummary, 'day'>, { timeZone, dayStartHour }: StudySettings): boolean =>
  day === studyDayOf(Date.now(), timeZone, dayStartHour);

/** Cards to answer now, in one deck or in all of them. */
export function leftIn({ counts, decks }: Pick<StudySummary, 'counts' | 'decks'>, deck?: number): number {
  if (deck === undefined) return counts.due + counts.newLeft;
  const today = decks.find(({ id }) => id === deck)?.today;
  return today ? today.fresh + today.due : 0;
}

/** "in 12 minutes", "in 3 hours". */
export function formatUntil(at: number, now: number, locale: string): string {
  const minutes = Math.max(1, Math.round((at - now) / 60_000));
  return new Intl.RelativeTimeFormat(locale).format(
    minutes < 60 ? minutes : Math.round(minutes / 60),
    minutes < 60 ? 'minute' : 'hour',
  );
}

/** What has cards in their learning minutes: the words that are studied here, or a deck of their Anki. */
interface StillToCome {
  counts: Pick<StudyCounts, 'later'>;
  nextDueAt: number | null;
}

/** When the first of them comes back today. Empty without any. Not all the cards of an Anki are words. */
export function whenTheyComeBack(
  t: (key: string, values: Record<string, unknown>, count: number) => string,
  { words, anki }: { words: StillToCome; anki: readonly StillToCome[] },
  now: number,
  locale: string,
): string {
  const later = [words, ...anki].filter(({ counts, nextDueAt }) => counts.later > 0 && nextDueAt !== null);
  if (later.length === 0) return '';
  const count = later.reduce((total, one) => total + one.counts.later, 0);
  const next = Math.min(...later.map(({ nextDueAt }) => Number(nextDueAt)));
  const text = later.some((one) => one !== words) ? 'study.end.cards.later' : 'study.end.later';
  return t(text, { count, wait: formatUntil(next, now, locale) }, count);
}

const spansOf = (tokens: readonly SlimToken[] | null | undefined, wordTokens: readonly number[]): MatchSpan[] =>
  wordTokens.flatMap((index) => {
    const token = tokens?.[index];
    return token ? [{ b: token.b, e: token.e, kind: 'word' as const }] : [];
  });

/** A scene as the rest of the site handles sentences, with the word marked in it. */
export function sceneResult(scene: StudyScene): SearchResult {
  const { segment, media, wordTokens } = scene;
  const matchSpans = spansOf(segment.textJa.tokens, wordTokens);
  return {
    media,
    segment: { ...segment, textJa: { ...segment.textJa, matchSpans } },
    blobAudio: null,
    blobAudioUrl: null,
    expandedWindow: null,
  };
}

/** What goes with the word of a card, whether it is a scene of ours or what the reader brought. */
export interface ShownScene {
  /** With the word marked in it. */
  sentence: { content: string; tokens?: SlimToken[] | null; matchSpans: MatchSpan[] } | null;
  picture: string | null;
  sound: string | null;
}
export function shownScene({ scene, own }: Pick<StudyCard, 'scene' | 'own'>): ShownScene | null {
  if (own) {
    const { sentence, picture, sound } = own;
    const { content, tokens, wordTokens } = sentence ?? {};
    return {
      sentence: content ? { content, tokens, matchSpans: spansOf(tokens, wordTokens ?? []) } : null,
      picture,
      sound,
    };
  }
  if (!scene) return null;
  const { textJa, urls } = sceneResult(scene).segment;
  return {
    sentence: { content: textJa.content, tokens: textJa.tokens, matchSpans: textJa.matchSpans ?? [] },
    picture: urls.imageUrl || null,
    sound: urls.audioUrl || null,
  };
}

/** The word said alone: as the reader brought it or, without that, the recording of the dictionary. */
export const wordSound = ({ wordSound: own, word }: Pick<StudyCard, 'wordSound' | 'word'>): string | null =>
  own ?? word.pitch?.find((one) => one.audioUrl)?.audioUrl ?? null;

/** The sound of its scene. A card without one still says its word, if the reader brought that. */
export const sceneSound = (card: Pick<StudyCard, 'scene' | 'own' | 'wordSound'>): string | null =>
  shownScene(card)?.sound ?? card.wordSound ?? null;

/** What sounds by itself with each side of a card, in order. */
export function soundsOf(
  card: StudyCard,
  side: 'front' | 'back',
  { frontSound, backSound }: Pick<StudyOptions, 'frontSound' | 'backSound'>,
): string[] {
  const said = side === 'back' ? backSound : frontSound;
  const word = said === 'word' || said === 'both' || (said === 'new' && card.schedule.state === 'new');
  const sounds = [word ? wordSound(card) : null, said === 'scene' || said === 'both' ? sceneSound(card) : null];
  return [...new Set(sounds.filter((sound) => sound !== null))];
}

/** What is worth having here before a card shows: its picture, and the word alone when that is said by itself. */
export const neededFor = ({
  picture,
  frontSound,
  backSound,
}: Partial<Pick<StudyOptions, 'picture' | 'frontSound' | 'backSound'>>) => ({
  pictures: picture !== 'never',
  words: frontSound === 'new' || frontSound === 'word' || backSound === 'word' || backSound === 'both',
});

/** A waiting time in the shortest form that says enough: 10 min, 3 d, 2.5 months. */
function waitParts(card: Pick<StudySchedule, 'state' | 'intervalDays' | 'dueAt'>, now: number) {
  if (card.state !== 'review') {
    // Counted to the second: it is told a moment after it was worked out, and half a minute less would be another number.
    const minutes = Math.max(1, Math.round(Math.round((card.dueAt - now) / 1_000) / 60));
    return minutes < 60
      ? { unit: 'minute' as const, value: minutes }
      : { unit: 'hour' as const, value: Math.round(minutes / 60) };
  }
  const days = card.intervalDays;
  if (days < 30) return { unit: 'day' as const, value: days };
  if (days < 365) return { unit: 'month' as const, value: Math.round((days / 30.4) * 2) / 2 };
  return { unit: 'year' as const, value: Math.round((days / 365) * 10) / 10 };
}

/** The locale's short name for a wait: "10 min", "3 días". */
export function formatWait(card: Pick<StudySchedule, 'state' | 'intervalDays' | 'dueAt'>, now: number, locale: string) {
  const { unit, value } = waitParts(card, now);
  return new Intl.NumberFormat(locale, {
    style: 'unit',
    unit,
    unitDisplay: unit === 'minute' || unit === 'hour' ? 'short' : 'long',
    maximumFractionDigits: 1,
  }).format(value);
}

/** How long some new words last at so many a day: "2 months". */
export function formatHowLong(words: number, perDay: number, locale: string): string {
  const days = Math.max(1, Math.ceil(words / perDay));
  const [value, unit] =
    days < 14
      ? [days, 'day']
      : days < 60
        ? [days / 7, 'week']
        : days < 700
          ? [days / 30.4, 'month']
          : [days / 365, 'year'];
  return new Intl.NumberFormat(locale, { style: 'unit', unit: String(unit), unitDisplay: 'long' }).format(
    Math.round(Number(value)),
  );
}

/** The name of an answer, among the texts of the site. */
export const answerText = (rating: number): string =>
  ({ 1: 'study.review.failed', 2: 'study.review.hard', 4: 'study.review.easy' })[rating] ?? 'study.review.knew';
