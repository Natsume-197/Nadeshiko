import type { AnkiDeckView } from '@brigadasos/nadeshiko-shared/ankiDeck';
import type { AnkiKeptDeck } from '@brigadasos/nadeshiko-shared/ankiKept';
import { DEFAULT_LEARN_AHEAD_MINUTES, LEARN_AHEAD_MS } from '@brigadasos/nadeshiko-shared/study';
import type { SourceEpisodes, SourceOptions, SourceWordsView } from '@brigadasos/nadeshiko-shared/studyApi';
import { isAudiobook, isYoutube } from '~/utils/media';
import type {
  DeckNumbers,
  SourceName,
  StudyDeck,
  StudyGlance,
  StudySettings,
  StudySource,
  StudySummary,
} from '~/utils/study';

/** The decks of the start page. Each one has the sources that give it new words, and can have a deck of the reader's Anki
 * in it, whose cards are its own. */

/** The numbers of a day, in the order and by the names that Anki gives them. */
export const COUNTS = [
  { kind: 'fresh', name: 'study.decks.fresh' },
  { kind: 'learning', name: 'study.decks.learning' },
  { kind: 'due', name: 'study.decks.review' },
] as const;

/** A deck with all that it has for today, the cards of their Anki too. */
export interface Deck extends StudyDeck {
  /** How the deck of their Anki that goes in it is. Null without one, or before that is known. */
  view: AnkiDeckView | null;
  /** It was one of their Anki, and what its cards had of their own there is still to come. */
  kept: AnkiKeptDeck | null;
}

/** Whether all its cards are the ones of their Anki, which says how they look and how many a day has. */
export const isOnlyAnki = ({ anki, sources, cards }: Pick<StudyDeck, 'anki' | 'sources' | 'cards'>): boolean =>
  anki !== null && sources.length === 0 && cards === 0;

/** Whether the cards that it brought from Anki in a file look as they did there. */
export const isAsInAnki = ({ looks, settings }: Pick<StudyDeck, 'looks' | 'settings'>): boolean =>
  looks && settings.asInAnki !== false;

/** How long before its minutes are up a word can come, with nothing else left. */
export const earlyFor = (settings: Pick<StudySettings, 'options'> | null): number =>
  (settings?.options.learnAhead ?? DEFAULT_LEARN_AHEAD_MINUTES) * 60_000;

const NOTHING: DeckNumbers = { fresh: 0, learning: 0, due: 0, minutes: 0 };
const plus = (a: DeckNumbers, b: DeckNumbers): DeckNumbers => ({
  fresh: a.fresh + b.fresh,
  learning: a.learning + b.learning,
  due: a.due + b.due,
  minutes: a.minutes + b.minutes,
});

export const cardsOf = ({ fresh, learning, due }: Omit<DeckNumbers, 'minutes'>): number => fresh + learning + due;
export const isEmpty = (today: DeckNumbers): boolean => cardsOf(today) === 0;

/** Whether a session of some words would show something. The ones being learned wait for their minutes, but for the last
 * few, which are `early`. */
function hasWords(today: DeckNumbers, { counts, nextDueAt }: StudySummary, now: number, early: number): boolean {
  if (today.fresh + today.due > 0) return true;
  return today.learning > 0 && (counts.due > 0 || (nextDueAt ?? Number.POSITIVE_INFINITY) <= now + early);
}
/** The same for a deck of their Anki. */
export function canStudyAnki(
  { status, counts, nextDueAt }: AnkiDeckView,
  now: number,
  early = LEARN_AHEAD_MS,
): boolean {
  if (status !== 'ready') return false;
  return (
    counts.due + counts.fresh > 0 || (nextDueAt ?? Number.POSITIVE_INFINITY) <= now + Math.min(early, LEARN_AHEAD_MS)
  );
}
export function canStudy(
  { id, view }: Pick<Deck, 'id' | 'view'>,
  summary: StudySummary,
  now: number,
  early = LEARN_AHEAD_MS,
): boolean {
  const own = summary.decks.find((deck) => deck.id === id)?.today ?? NOTHING;
  return hasWords(own, summary, now, early) || (view !== null && canStudyAnki(view, now, early));
}
/** Whether today's session would show something, of any deck. */
export function canStudyToday(
  summary: StudySummary,
  settings: Pick<StudySettings, 'options'> | null,
  anki: readonly AnkiDeckView[],
  now: number,
): boolean {
  const early = earlyFor(settings);
  return hasWords(wordsToday(summary), summary, now, early) || anki.some((view) => canStudyAnki(view, now, early));
}

/** What there is today of all the words here. */
export function wordsToday({ counts, minutes }: StudySummary): DeckNumbers {
  const { due, learning, later, newLeft } = counts;
  return { fresh: newLeft, learning: learning + later, due: due - learning, minutes };
}
/** What there is today in a deck of their Anki. */
export function ankiToday({ status, counts, minutes }: AnkiDeckView): DeckNumbers {
  if (status !== 'ready') return NOTHING;
  const { fresh, learning, due, later } = counts;
  return { fresh, learning: learning + later, due: due - learning, minutes };
}
/** What there is today, with the decks of their Anki. */
export const allToday = (summary: StudySummary, anki: readonly AnkiDeckView[]): DeckNumbers =>
  anki.map(ankiToday).reduce(plus, wordsToday(summary));

/** The same as the header of the site says it. Null for who does not study. */
export function glanceOf(summary: StudySummary, anki: readonly AnkiDeckView[]): StudyGlance | null {
  if (summary.decks.length === 0 && summary.cards === 0) return null;
  const { fresh, learning, due, minutes } = allToday(summary, anki);
  return { fresh, due: learning + due, minutes: summary.behind ? null : minutes, done: summary.today.words };
}

/** The cards that decks of their Anki have waiting. Only those that are ready give any. */
export const leftInAnki = (decks: readonly AnkiDeckView[]): number =>
  decks.reduce((sum, { status, counts }) => sum + (status === 'ready' ? counts.due + counts.fresh : 0), 0);

/** The decks of a summary, each one with its deck of their Anki. `left` are those that have left it. */
export const decksOf = (
  { decks }: Pick<StudySummary, 'decks'>,
  anki: readonly AnkiDeckView[],
  left: readonly AnkiKeptDeck[] = [],
): Deck[] =>
  decks.map((deck) => {
    const view = anki.find(({ id }) => id === deck.anki) ?? null;
    const kept = left.find((one) => one.deck === deck.id) ?? null;
    return { ...deck, view, kept, today: view ? plus(deck.today, ankiToday(view)) : deck.today };
  });

/** Words of a source that are still to be finished: the ones in their first steps, and the ones to come. */
export const toGo = ({ total, known, mature, young, out }: SourceWordsView): number =>
  Math.max(0, total - known - mature - young - out);
/** How much of it is done, from 0 to 1: learned here, known already, or not wanted. */
export const shareDone = ({ total, known, mature, out }: SourceWordsView): number =>
  total > 0 ? (known + mature + out) / total : 0;

/** The episode that a show is studied at. The one they chose holds until their AniList or MyAnimeList says another. */
export function episodeAt({ first, last, list }: SourceEpisodes, { episode, listAt }: SourceOptions): number {
  const isChosen = episode !== null && (list === null || list === listAt);
  return Math.min(last, Math.max(first, isChosen ? episode : (list ?? first)));
}
/** What is saved when they choose an episode. The one of their list follows it from then on. */
export const chooseEpisode = ({ list }: SourceEpisodes, episode: number): Pick<SourceOptions, 'episode' | 'listAt'> =>
  episode === list ? { episode: null, listAt: null } : { episode, listAt: list };
/** The episodes of a source that goes one at a time, or null for one that is studied whole, as all are without Plus. */
export const episodesOf = ({ episodes, options }: Pick<StudySource, 'episodes' | 'options'>, isPlus: boolean) =>
  (isPlus && options.byEpisode && episodes) || null;

/** The letters that stand for a list where a show has its cover: its level, or how many thousand words it has. */
export function listMark(list: string): string {
  const level = /^jlpt-(n[1-5])$/.exec(list)?.[1];
  if (level) return level.toUpperCase();
  const words = Number(/-(\d+)k?$/.exec(list)?.[1] ?? 0);
  return words >= 1_000 ? `${words / 1_000}k` : '';
}

/** The page with the words of a source: its cards, or the ones to come while it has none. */
export const wordsPath = ({ id, words }: Pick<StudySource, 'id' | 'words'>): string =>
  `/srs/cards?${words.mature + words.young === 0 ? 'filter=next&' : ''}source=${id}`;

/** What kind of thing a source is, by the name of its text. */
export function sourceKind({ kanji, list, media, text, collection }: SourceName): string {
  if (kanji) return kanji.unit === 'kana' ? 'study.new.ways.kana' : 'study.new.ways.kanji';
  if (list) return 'study.source.kind.list';
  if (text) return 'study.source.kind.text';
  if (collection) return 'study.source.kind.collection';
  if (isAudiobook(media)) return 'study.source.kind.audiobook';
  if (isYoutube(media)) return 'study.source.kind.youtube';
  if (media?.film) return 'study.source.kind.film';
  return media?.category === 'JDRAMA' ? 'study.source.kind.drama' : 'study.source.kind.anime';
}

/** What the parts of a title are called, by the names of their texts: episodes, chapters of a book or videos. */
export function partTexts(media: SourceName['media']) {
  const unit = isAudiobook(media) ? 'chapter' : isYoutube(media) ? 'video' : 'episode';
  return {
    one: `study.source.${unit}`,
    all: `study.source.${unit}s`,
    now: `study.source.${unit}Now`,
    by: `study.source.by.${unit}`,
    byAbout: `study.source.by.${unit}About`,
  };
}
