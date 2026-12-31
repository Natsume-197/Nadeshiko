import { KNOWN_INTERVAL_DAYS, newSchedule, type StudySchedule } from '@brigadasos/nadeshiko-shared/study';
import type { LocationQuery, LocationQueryRaw } from 'vue-router';
import { romajiToKana } from '#shared/utils/learnSearch';
import {
  type CardAction,
  type ExportedReview,
  formatWait,
  type OwnScene,
  type RestingCards,
  STUDY_API,
  type StudyCard,
} from '~/utils/study';
import { sendChange } from '~/utils/studyChanges';
import {
  type AnkiCardDetail,
  CARD_FILTERS,
  CARD_MARKS,
  CARD_ORIGINS,
  CARD_SORTS,
  type CardFilter,
  type CardMark,
  type CardMemory,
  type CardOrigin,
  type CardPage,
  type CardSort,
  type CardStanding,
  type ListedCard,
} from '@brigadasos/nadeshiko-shared/studyApi';

export {
  type AnkiCardDetail,
  CARD_FILTERS,
  CARD_MARKS,
  CARD_ORIGINS,
  CARD_SORTS,
  CARDS_PER_PAGE,
  CARDS_PER_REQUEST,
  type CardFilter,
  type CardMark,
  type CardMemory,
  type CardOrigin,
  type CardPage,
  type CardReview,
  type CardSort,
  type CardStanding,
  type ListedCard,
  MAX_LISTED_KEYS,
} from '@brigadasos/nadeshiko-shared/studyApi';

/** The reader's cards as a list to look through (`/v1/user/study/cards`): its shapes, its address and its calls. */

/** How a card that comes in a review is going, by its dates. */
export function cardStandingOf({ state, intervalDays }: Pick<StudySchedule, 'state' | 'intervalDays'>): CardStanding {
  if (state === 'new') return 'new';
  if (state !== 'review') return 'learning';
  return intervalDays >= KNOWN_INTERVAL_DAYS ? 'mature' : 'young';
}

export interface CardListing {
  q: string;
  filter: CardFilter;
  mark: CardMark | null;
  from: CardOrigin | null;
  deck: number | null;
  /** One of the sources of a deck. */
  source: number | null;
  sort: CardSort;
  /** The other way round. */
  back: boolean;
  page: number;
}

export interface CardDetail extends Pick<ListedCard, 'standing' | 'slipping' | 'dueIn'> {
  card: StudyCard;
  /** Null for a word that has no card yet. */
  addedAt: number | null;
  addedFrom: string | null;
  /** What it brought from another app, whether it is showing it or not. */
  own?: OwnScene | null;
  /** How likely the reader is to remember it today, 0 to 1; null while it is being learned. */
  recall: number | null;
  /** The same since its first answer. */
  memory: CardMemory | null;
  /** Its place among the new ones of its deck, null once it has begun. */
  position: number | null;
  /** How many scenes say its word. */
  scenes: number;
  /** Oldest first. */
  reviews: ExportedReview[];
}

/** What any list with cards says of each one. */
export interface CardInList
  extends Pick<ListedCard, 'key' | 'headword' | 'reading' | 'furigana' | 'meaning' | 'standing'>,
    Partial<Pick<ListedCard, 'deck'>> {}

/** The card of a line of a list, as far as the line knows. */
export const cardInBrief = ({ key, headword, reading, furigana, meaning, deck }: CardInList): StudyCard => ({
  key,
  deck: deck ?? null,
  source: null,
  schedule: newSchedule(),
  word: { id: '', headword, reading, furigana: furigana ?? undefined },
  scene: null,
  ambiguous: false,
  slipping: false,
  failed: 0,
  pinned: false,
  meaning,
  note: null,
});

/** Whether what a list shows is one of the ways a card can be going, which have a colour. */
export const isStanding = (filter: CardFilter): filter is Exclude<CardFilter, 'all' | 'due' | 'next' | 'removed'> =>
  filter !== 'all' && filter !== 'due' && filter !== 'next' && filter !== 'removed';

export const isInAnki = (key: string | null): boolean => key?.startsWith('anki:') ?? false;

// Before a first review the only bulk actions are vocabulary marks.
export const canSelectCard = (key: string, next: boolean) =>
  !isInAnki(key) && !(next && (key.startsWith('kanji:') || key.endsWith(':writing')));

/** What the reader can do to cards here. Taking a mark of known off is `resume`. */
export type CardChange = Exclude<CardAction, 'unmark' | 'today'>;

const ANSWERED: CardChange[] = ['suspend', 'known', 'later', 'restart', 'remove'];
/** Among these there can be some that are resting. */
const ANY: CardChange[] = ['suspend', 'known', 'resume', 'later', 'restart', 'remove'];
/** What can be done with the cards under each filter, what is done most first. */
export const CHANGES_FOR: Record<CardFilter, readonly CardChange[]> = {
  all: ANY,
  due: ANSWERED,
  next: ['known', 'ignore'],
  new: ['suspend', 'known', 'later', 'remove'],
  learning: ANSWERED,
  young: ANSWERED,
  mature: ANSWERED,
  known: ['resume', 'restart', 'remove'],
  paused: ['resume', 'known', 'restart', 'remove'],
  removed: ['restore'],
};

export interface FoundWord {
  wordId: number;
  headword: string;
  reading: string | null;
  gloss: string;
}

const oneOf = <T extends string>(names: readonly T[], raw: unknown): T | undefined =>
  names.find((name) => name === raw);

/** The number of a deck or of a source in an address. */
export const readId = (raw: unknown): number | null => (/^[1-9]\d{0,8}$/.test(String(raw)) ? Number(raw) : null);

/** The list an address asks for. What it gets wrong counts as not said. */
export function readListing(query: LocationQuery): CardListing {
  return {
    q: typeof query.q === 'string' ? query.q : '',
    filter: oneOf(CARD_FILTERS, query.filter) ?? 'all',
    mark: oneOf(CARD_MARKS, query.mark) ?? null,
    from: oneOf(CARD_ORIGINS, query.from) ?? null,
    deck: readId(query.deck),
    source: readId(query.source),
    sort: oneOf(CARD_SORTS, query.sort) ?? 'due',
    back: query.back === '1',
    page: /^[1-9]\d{0,4}$/.test(String(query.page)) ? Number(query.page) : 1,
  };
}

/** The address of a list, without what is usual. */
export function listingQuery(listing: CardListing): LocationQueryRaw {
  const { q, filter, mark, from, deck, source, sort, back, page } = listing;
  return {
    ...(q ? { q } : {}),
    ...(filter === 'all' ? {} : { filter }),
    ...(mark ? { mark } : {}),
    ...(from ? { from } : {}),
    ...(deck === null ? {} : { deck }),
    ...(source === null ? {} : { source }),
    ...(sort === 'due' ? {} : { sort }),
    ...(back ? { back: 1 } : {}),
    ...(page === 1 ? {} : { page }),
  };
}

/** The words to come and the deleted cards are apart: they have no marks and it is not asked where they came from. */
const isApart = (filter: CardFilter) => filter === 'next' || filter === 'removed';

/** Another list, from its first page unless the change says which. */
export function changeListing(listing: CardListing, change: Partial<CardListing>): CardListing {
  const next = { ...listing, page: 1, ...change };
  if (!isApart(next.filter) || (next.mark === null && next.from === null)) return next;
  return change.mark || change.from ? { ...next, filter: 'all' } : { ...next, mark: null, from: null };
}

/** The same for the server, which also looks for the kana a search in romaji spells. */
function askFor(listing: CardListing) {
  const kana = romajiToKana(listing.q);
  return { ...listingQuery(listing), ...(kana ? { kana } : {}) };
}

/** Stops the second click of a double click: what the first one did may have put another button there, even Delete. */
export function firstClickOnly(event: MouseEvent) {
  if (event.detail > 1) event.stopPropagation();
}

/** Whether a card can come up today: its day is here, or it is new and was not left for tomorrow. */
export const isForToday = ({ standing, dueIn }: Pick<ListedCard, 'standing' | 'dueIn'>): boolean =>
  dueIn === 0 || (standing === 'new' && dueIn === null);

/** Whether a card is out of the reviews for now: paused, or because the reader knows its word. */
export const isResting = ({ standing }: Pick<ListedCard, 'standing'>): boolean =>
  standing === 'paused' || standing === 'known';

/** The actions that leave these cards as they were before `action`, which said which ones were resting. */
export function undoActions(
  action: CardAction,
  keys: string[],
  { paused, known, ignored }: RestingCards,
): Array<{ action: CardAction; keys: string[] }> {
  const without = (...some: string[][]) => keys.filter((key) => !some.some((resting) => resting.includes(key)));
  const rest: Array<{ action: CardAction; keys: string[] }> = [
    { action: 'suspend', keys: paused },
    { action: 'known', keys: known },
    { action: 'ignore', keys: ignored },
  ];
  switch (action) {
    case 'suspend':
      return [{ action: 'resume', keys: without(paused, known, ignored) }];
    case 'resume':
      return rest;
    case 'remove':
      return [{ action: 'restore', keys }, ...rest];
    case 'restore':
      return [{ action: 'remove', keys }, ...rest];
    case 'later':
      return [{ action: 'today', keys }];
    case 'known':
    case 'ignore':
      return [{ action: 'unmark', keys: without(known, ignored) }, ...rest];
    default:
      return [];
  }
}

/** When a card comes back: "today", "in 3 days", "in 6 weeks", "in 4 months". */
export function formatDueIn(days: number, locale: string): string {
  if (days < 14) return new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(days, 'day');
  const relative = new Intl.RelativeTimeFormat(locale);
  if (days < 60) return relative.format(Math.round(days / 7), 'week');
  return days < 365
    ? relative.format(Math.round(days / 30.4), 'month')
    : relative.format(Math.round((days / 365) * 10) / 10, 'year');
}

/** Some days as they are told: "6 days", "2.5 months". */
export const formatDays = (days: number, locale: string): string =>
  formatWait({ state: 'review', intervalDays: days, dueAt: 0 }, 0, locale);

/** What an answer gave: days when positive and seconds when negative. */
export const formatInterval = (interval: number, locale: string): string =>
  interval > 0
    ? formatDays(interval, locale)
    : formatWait({ state: 'learning', intervalDays: 0, dueAt: -interval * 1000 }, 0, locale);

/** How long something took: "6 sec", "4 min", "2.5 hr". `narrow`: "4m", where there is no room. */
export function formatTook(ms: number, locale: string, unitDisplay: 'short' | 'narrow' = 'short'): string {
  const seconds = ms / 1000;
  const [value, unit] =
    seconds < 60 ? [seconds, 'second'] : seconds < 3600 ? [seconds / 60, 'minute'] : [seconds / 3600, 'hour'];
  return new Intl.NumberFormat(locale, {
    style: 'unit',
    unit: String(unit),
    unitDisplay,
    maximumFractionDigits: unit === 'hour' ? 1 : 0,
  }).format(ms > 0 ? Math.max(1, Number(value)) : 0);
}

export const studyCardsApi = {
  list: (listing: CardListing, locale: 'en' | 'es', signal: AbortSignal) =>
    $fetch<CardPage>(`${STUDY_API}/cards`, { query: { ...askFor(listing), locale }, signal }),
  keys: (listing: CardListing) => $fetch<{ keys: string[] }>(`${STUDY_API}/cards/keys`, { query: askFor(listing) }),
  /** `next` is for a word that has no card yet: the one it will have. */
  detail: (key: string, locale: 'en' | 'es', next = false) =>
    $fetch<CardDetail>(`${STUDY_API}/cards/detail`, { query: { key, locale, ...(next ? { next: 1 } : {}) } }),
  inAnki: (key: string, locale: 'en' | 'es') =>
    $fetch<AnkiCardDetail>(`${STUDY_API}/cards/detail`, { query: { key, locale } }),
  undoRestarts: (clientIds: string[], reader: number) =>
    sendChange(`${STUDY_API}/undo`, { method: 'POST', body: { clientIds, reader } }),
  /** Puts a card with its history under another word, and says its new key. */
  move: (key: string, { wordId, reading }: Pick<FoundWord, 'wordId' | 'reading'>, reader: number) =>
    sendChange<{ key: string }>(`${STUDY_API}/cards`, {
      method: 'PATCH',
      body: { key, word: { wordId, reading }, reader },
    }),
  /** The dictionary's words written or read exactly like this. */
  words: (q: string, signal: AbortSignal) =>
    $fetch<{ words: FoundWord[] }>('/v1/user/vocabulary/search', { query: { q }, signal }),
};
