import type { DataSource } from 'typeorm';
import {
  DEFAULT_SOURCE_OPTIONS,
  type KanjiSelection,
  SOURCE_AMOUNTS,
  SOURCE_ORDERS,
  SOURCE_SCENES,
  SOURCE_WORDS,
  type SourceCover,
  type SourceOptions,
  withoutPlus,
  WORD_KINDS,
} from '@brigadasos/nadeshiko-shared/studyApi';
import { isRecord } from '@brigadasos/nadeshiko-shared/records';
import { logger } from '@config/log';
import {
  sceneCounts,
  showOf,
  sourceWords,
  storyWords,
  type SourceWords,
  type StudyShow,
  type WantedSource,
} from './sources';
import { shareAfter, type Unlocking, wordsForShare } from './opening';
import { storedSentences } from './showSentences';
import { soon, unlockOrder } from './unlock';

/** Which words of a source its reader studies, and which of them go first. */

const isWhole = (value: unknown, min: number, max: number): boolean =>
  Number.isInteger(value) && (value as number) >= min && (value as number) <= max;
const isOneOf =
  (choices: readonly unknown[]) =>
  (value: unknown): boolean =>
    choices.includes(value);

const CHECKS: { [K in keyof SourceOptions]: (value: unknown) => boolean } = {
  what: isOneOf(SOURCE_WORDS),
  amount: (value) => isWhole(value, 0, 99_999),
  skip: (value) => isWhole(value, 0, 99_998),
  order: isOneOf(SOURCE_ORDERS),
  kanjiOnly: (value) => typeof value === 'boolean',
  scenes: isOneOf(SOURCE_SCENES),
  byEpisode: (value) => typeof value === 'boolean',
  episode: (value) => value === null || isWhole(value, 0, 32_767),
  listAt: (value) => value === null || isWhole(value, 0, 32_767),
  without: (value) => Array.isArray(value) && new Set(value).size === value.length && value.every(isOneOf(WORD_KINDS)),
};

/** All the options of a source, out of what is stored or was sent of them, and whether all of that was right. */
export function readSourceOptions(raw: unknown): { options: SourceOptions; valid: boolean } {
  if (!isRecord(raw)) return { options: { ...DEFAULT_SOURCE_OPTIONS }, valid: false };
  // Words are not written: writing is for a source of kanji. A page from before may still send it.
  const entries = Object.entries(raw).filter(([key]) => key !== 'practice');
  const known = entries.filter(([key, value]) => CHECKS[key as keyof SourceOptions]?.(value));
  const options: SourceOptions = { ...DEFAULT_SOURCE_OPTIONS, ...Object.fromEntries(known) };
  const { what } = options;
  if (what === 'all') return { options: { ...options, amount: 0, skip: 0 }, valid: known.length === entries.length };
  const { usual, most } = SOURCE_AMOUNTS[what];
  const amount = Math.min(most, options.amount || usual);
  const skip = what === 'common' || what === 'story' ? Math.min(options.skip, amount - 1) : 0;
  return { options: { ...options, amount, skip }, valid: known.length === entries.length };
}

/** What the reader changed: the rest goes on being the usual, whatever that is one day. */
export const chosenOptions = (options: SourceOptions): Partial<SourceOptions> =>
  Object.fromEntries(
    Object.entries(options).filter(
      ([key, value]) => String(value) !== String(DEFAULT_SOURCE_OPTIONS[key as keyof SourceOptions]),
    ),
  );

/** A source with what its options do for its reader: some of what a show can do is part of Plus. */
export const optionsFor = <S extends WantedSource>(plus: boolean, source: S): S =>
  plus || !showOf(source) ? source : { ...source, options: withoutPlus(source.options) };

/** The words that a source gives, in study order. */
export interface GivenWords {
  ids: number[];
  /** The scene a word was saved with, for collections. */
  segments?: Map<number, number>;
}

/** The words of a show by when they come up. Null for what has no such order, or cannot be read now. */
async function inStory(db: DataSource, source: WantedSource, words: SourceWords): Promise<number[] | null> {
  const show = showOf(source);
  // The scenes of a collection are in the order that its reader gave them, and so are its words.
  if (!show) return source.kind === 'collection' ? words.ids : null;
  try {
    return [...(await storyWords(db, show))];
  } catch (error) {
    logger.warn({ err: error, show }, 'Could not put the words of a show in the order they come up');
    return null;
  }
}

/** The words of a source with the kinds that its reader wants, and of those, the ones they chose. `cover` does nothing
 * here: it takes the sentences of a show. */
async function chosenWords(db: DataSource, source: WantedSource, words: SourceWords): Promise<number[]> {
  const { what, amount, skip, kanjiOnly, without } = source.options;
  const off = new Set(without.map((kind) => WORD_KINDS.indexOf(kind)));
  const isOf = (place: number): boolean => {
    if ((kanjiOnly && words.kana[place]) || off.has(words.kinds[place] ?? 0)) return false;
    if (what === 'times') return (words.times[place] ?? 0) >= amount;
    if (what !== 'common') return true;
    const rank = words.ranks[place] ?? 0;
    return rank > skip && rank <= amount;
  };
  const ids = words.ids.filter((_, place) => isOf(place));
  if (what !== 'story') return ids;
  const story = await inStory(db, source, words);
  if (!story) return ids;
  const left = new Set(ids);
  const first = new Set(story.filter((id) => left.has(id)).slice(skip, amount));
  return ids.filter((id) => first.has(id));
}

const takesAll = ({ what, kanjiOnly, without }: SourceOptions): boolean =>
  (what === 'all' || what === 'cover') && !kanjiOnly && without.length === 0;

/** The words `ids` of a show in the order that opens the most of its sentences, or in the one of `said`: a sentence with
 * a word that is not among them stays closed. Null while the sentences cannot be read. */
function unlocking(
  db: DataSource,
  userId: number,
  understood: ReadonlySet<number>,
  show: StudyShow,
  { options }: WantedSource,
  ids: readonly number[],
  said?: readonly number[],
): Promise<Unlocking | null> {
  if (takesAll(options)) return unlockOrder(db, userId, understood, show, undefined, said);
  const { order: _order, scenes: _scenes, byEpisode: _by, episode: _episode, listAt: _list, ...which } = options;
  return unlockOrder(db, userId, understood, show, { key: JSON.stringify(which), ids: new Set(ids) }, said);
}

/** How the words of a show open its sentences for its reader, in the order that they would learn them. */
export interface Covering {
  order: Unlocking;
  /** The words that they could want of it. */
  ids: readonly number[];
  understood: ReadonlySet<number>;
}

async function covering(
  db: DataSource,
  userId: number,
  understood: ReadonlySet<number>,
  show: StudyShow,
  source: WantedSource,
  words: SourceWords,
  ids: readonly number[],
): Promise<Covering | null> {
  // By the words that open the most sentences only when they go first too: it takes fewer of them.
  const said = source.options.order === 'usual' ? undefined : mostRepeated(words, ids);
  const order = await unlocking(db, userId, understood, show, source, ids, said);
  return order && { order, ids, understood };
}

/** The same for a show whose reader has not chosen a share of it, in case they do. Null when its sentences are not at hand:
 * then they are read once they choose one. */
export async function coveringAtHand(
  db: DataSource,
  userId: number,
  understood: () => Promise<ReadonlySet<number>>,
  source: WantedSource,
): Promise<Covering | null> {
  const show = showOf(source);
  if (!show || 'textId' in show || !(await storedSentences(db, show.mediaId))) return null;
  const { usual: amount } = SOURCE_AMOUNTS.cover;
  const asked: WantedSource = { ...source, options: { ...source.options, what: 'cover', amount, skip: 0 } };
  const words = await sourceWords(db, source);
  return covering(db, userId, await understood(), show, asked, words, await chosenWords(db, asked, words));
}

/** How many words each share of the show takes, from 0 to 100, and how many of them are still to learn. */
export function everyShare({ order, ids, understood }: Covering, isLeft: (id: number) => boolean): SourceCover {
  // What the reader understands already stays: it says how far they are.
  const stays = ids.filter((id) => understood.has(id));
  const left = [stays.filter(isLeft).length];
  for (const [i, id] of order.words.entries()) left.push((left[i] ?? 0) + Number(isLeft(id)));
  const all = ids.filter(isLeft).length;
  const most = shareAfter(order, order.words.length);
  const cover: SourceCover = { now: shareAfter(order), total: [], left: [] };
  for (let share = 0; share <= 100; share++) {
    // All of them when they are not enough to understand so much.
    const needed = share <= most ? wordsForShare(order, share) : null;
    cover.total.push(needed === null ? ids.length : stays.length + needed);
    cover.left.push(needed === null ? all : (left[needed] ?? 0));
  }
  return cover;
}

/** The words of a source that its reader wants, and how many it has in all. For who wants a share of a show, also how its
 * words open it; `waiting` when its sentences could not be read, or not in `patience` ms, and then they are all of them. */
export async function wantedWords(
  db: DataSource,
  userId: number,
  understood: () => Promise<ReadonlySet<number>>,
  source: WantedSource,
  patience?: number,
): Promise<
  GivenWords & {
    all: number;
    practiceOf: (id: number) => KanjiSelection['skill'] | undefined;
    covering?: Covering;
    waiting?: true;
  }
> {
  const words = await sourceWords(db, source);
  const ids = source.kanji ? words.ids : await chosenWords(db, source, words);
  // Only kanji studied in their words writes those words; any other source teaches to read them.
  const unit = source.kanji?.unit;
  const practice = unit === 'word' || unit === 'homophones' ? source.kanji?.skill : undefined;
  const writable = practice === 'both' ? new Set(words.ids.filter((_, i) => !words.kana[i])) : null;
  const practiceOf = (id: number) => (writable && !writable.has(id) ? ('recognition' as const) : practice);
  const wanted = { all: words.ids.length, ids, segments: words.segments, practiceOf };
  const { what, amount } = source.options;
  const show = showOf(source);
  if (what !== 'cover' || !show) return wanted;
  const known = await understood();
  const reading = covering(db, userId, known, show, source, words, ids);
  const found = patience === undefined ? await reading : await soon(reading, patience);
  if (!found) return { ...wanted, waiting: true };
  const { order } = found;
  // All of them when they are not enough to understand so much.
  if (shareAfter(order, order.words.length) < amount) return { ...wanted, covering: found };
  const needed = new Set(order.words.subarray(0, wordsForShare(order, amount)));
  // What the reader understands already stays: it says how far they are.
  return { ...wanted, ids: ids.filter((id) => needed.has(id) || known.has(id)), covering: found };
}

/** Words in the order that a place for each of them gives, the ones without one last. */
function byPlace(ids: readonly number[], placeOf: (id: number) => number | undefined): number[] {
  const places = new Map(ids.map((id) => [id, placeOf(id) ?? Number.POSITIVE_INFINITY]));
  // Between two without a place there is no difference to count.
  return [...ids].sort((a, b) => {
    const [first, second] = [places.get(a) as number, places.get(b) as number];
    return first === second ? 0 : first - second;
  });
}

/** Always the same number for a word in a source or a deck, in no order that can be seen. */
function lotOf(wordId: number, where: number): number {
  let mix = Math.imul(wordId ^ Math.imul(where, 0x9e3779b1), 0x85ebca6b);
  mix ^= mix >>> 13;
  return Math.imul(mix, 0xc2b2ae35) >>> 0;
}
export const atRandom = (ids: readonly number[], where: number): number[] => byPlace(ids, (id) => lotOf(id, where));

/** The ones that the source itself says most first. */
function mostRepeated(words: SourceWords, ids: readonly number[]): number[] {
  const times = new Map(words.ids.map((id, i) => [id, words.times[i] ?? 0]));
  return byPlace(ids, (id) => -(times.get(id) ?? 0));
}

/** The ones our scenes say most first. */
export async function mostSaid(ids: readonly number[]): Promise<number[]> {
  const counts = await sceneCounts();
  return byPlace(ids, (id) => -(counts.get(id) ?? 0));
}

/** The words of a source as its reader wants them, the first to study first. Of a show, without another order, the ones
 * that open the most of it: as they were when that takes long, because somebody waits for the first card. */
export async function inSourceOrder(
  db: DataSource,
  userId: number,
  understood: () => Promise<ReadonlySet<number>>,
  source: WantedSource & { id: number },
  ids: readonly number[],
): Promise<readonly number[]> {
  const { order } = source.options;
  if (order === 'common') return mostSaid(ids);
  if (order === 'random') return atRandom(ids, source.id);
  const show = showOf(source);
  if (order === 'said') return mostRepeated(await sourceWords(db, source), ids);
  if (order === 'story') {
    const story = await inStory(db, source, await sourceWords(db, source));
    if (!story) return ids;
    const places = new Map(story.map((id, i) => [id, i]));
    return byPlace(ids, (id) => places.get(id));
  }
  if (!show) return ids;
  const opening = await soon(unlocking(db, userId, await understood(), show, source, ids));
  if (!opening) return ids;
  const places = new Map(Array.from(opening.words, (id, i) => [id, i]));
  return byPlace(ids, (id) => places.get(id));
}
