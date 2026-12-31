import type { DataSource } from 'typeorm';
import type { StudyOptions } from '@brigadasos/nadeshiko-shared/studyApi';
import { hasPlus } from '@app/services/vocabulary/quota';
import type { CachedUserVocabulary } from '@app/services/vocabulary/types';
import { CARD_COLUMNS, comesUp, type StudyCardRow } from './cards';
import type { ByDeck, DeckRow } from './decks';
import { episodesAhead } from './episodes';
import type { StudyReader } from './session';
import { extraNewOn, newLeftOf, type StudySettings, startOfDay, todayOf } from './settings';
import { atRandom, inSourceOrder, mostSaid, optionsFor, wantedWords } from './sourceOptions';
import { loadSources, type SourceRow, wordStandings } from './sources';
import { TAKEN_IN_ANKI } from './theirAnki';
import { whatTheyUnderstand } from './unlock';
import { type Day, daysOf, newLeftIn, newLeftToday, newToday, opensToday } from './waiting';

/** Which words come next: the ones that the reader saved by hand, and the ones that the sources of their decks give. */

/** A word that a source gives, which has no card yet. */
export interface SourceWord {
  writing?: boolean;
  wordId: number;
  sourceId: number;
  segmentId: number | null;
}

/** What the sources of a reader give, for one answer to them. */
export interface Giving {
  /** The ones that are not paused, by deck. */
  sources: ReadonlyMap<number, readonly SourceRow[]>;
  /** The words of a source that can be given: they do not know them, ignore them nor study them here or elsewhere. */
  openIn: (source: SourceRow) => Promise<number[]>;
  /** The same in the order it gives them. A show studied by episode is read no further than it takes to have `enough`. */
  wordsOf: (source: SourceRow, enough: number) => Promise<readonly SourceWord[]>;
  /** New words begun today of each source. */
  givenToday: () => Promise<ReadonlyMap<number, number>>;
}

async function countGiven(db: DataSource, userId: number, settings: StudySettings): Promise<Map<number, number>> {
  const rows: Array<{ source: number; words: number }> = await db.query(
    `SELECT c.source_id AS source, count(DISTINCT c.id)::int AS words
       FROM "StudyReview" r JOIN "StudyCard" c ON c.id = r.card_id
      WHERE r.user_id = $1 AND r.reviewed_at >= $2 AND r.state_before = 0 AND r.rating > 0 AND r.undone_at IS NULL
        AND c.source_id IS NOT NULL AND NOT ${TAKEN_IN_ANKI} GROUP BY 1`,
    [userId, daysOf(settings)[0]],
  );
  return new Map(rows.map((row) => [row.source, row.words]));
}

/** A show studied by episode is read as far as this many of them, and then as a whole: nobody has learned so many ahead. */
const EPISODES_AHEAD = 12;

/** The same work, done once for each of these. */
function once<K, T>(work: (of: K) => Promise<T>): (of: K) => Promise<T> {
  const done = new Map<K, Promise<T>>();
  return (of) => {
    const known = done.get(of) ?? work(of);
    done.set(of, known);
    return known;
  };
}

export async function loadGiving(
  db: DataSource,
  reader: StudyReader,
  vocabulary: CachedUserVocabulary,
  settings: StudySettings,
): Promise<Giving> {
  const { id: userId } = reader;
  const [active, standing, plus] = await Promise.all([
    loadSources(db, userId, true),
    wordStandings(db, userId, vocabulary),
    hasPlus(reader),
  ]);
  const sources = new Map<number, SourceRow[]>();
  for (const source of active) {
    sources.set(source.deck_id, [...(sources.get(source.deck_id) ?? []), optionsFor(plus, source)]);
  }
  const understood = whatTheyUnderstand(db, userId, vocabulary);
  const wanted = once((source: SourceRow) => wantedWords(db, userId, understood, source));
  const given = once(() => countGiven(db, userId, settings));
  const givenBy = once(async (source: SourceRow): Promise<SourceWord[]> => {
    const { ids, segments, practiceOf } = await wanted(source);
    const ordered = await inSourceOrder(db, userId, understood, source, ids);
    return ordered.flatMap((wordId, i) => {
      const practice = practiceOf(wordId);
      if (standing(wordId, practice) !== 'left') return [];
      // The queue already separates siblings. Alternate which skill appears first for a new pair.
      const writing =
        practice === 'writing' ||
        (practice === 'both' && standing(wordId, 'writing') === 'left' && (i % 2 === 0 || standing(wordId) !== 'left'));
      return [
        { wordId, sourceId: source.id, segmentId: segments?.get(wordId) ?? null, ...(writing && { writing: true }) },
      ];
    });
  });
  const ahead = once(async (source: SourceRow) => episodesAhead(source)?.slice(0, EPISODES_AHEAD) ?? null);
  return {
    sources,
    openIn: async (source) => {
      const { ids, practiceOf } = await wanted(source);
      return ids.filter((id) => standing(id, practiceOf(id)) === 'left');
    },
    async wordsOf(source, enough) {
      const words = new Map<number, SourceWord>();
      const add = (more: readonly SourceWord[]) => {
        for (const word of more) if (!words.has(word.wordId)) words.set(word.wordId, word);
      };
      for (const episode of (await ahead(source)) ?? []) {
        if (words.size >= enough) return [...words.values()];
        add(await givenBy(episode));
      }
      // Then what is left of the whole show, the episodes before this one too.
      if (words.size < enough) add(await givenBy(source));
      return [...words.values()];
    },
    givenToday: () => given(null),
  };
}

/** One word of each source in turn, first the source that has given fewest today. */
function* inTurns(sources: ReadonlyArray<{ words: readonly SourceWord[]; given: number }>): Generator<SourceWord> {
  const taken = new Set<number>();
  const left = sources.map((source) => ({ ...source, at: 0 }));
  for (;;) {
    let next: (typeof left)[number] | undefined;
    for (const source of left) {
      while (source.at < source.words.length && taken.has(source.words[source.at]?.wordId ?? 0)) source.at += 1;
      if (source.at < source.words.length && (!next || source.given < next.given)) next = source;
    }
    const word = next?.words[next.at];
    if (!next || !word) return;
    taken.add(word.wordId);
    next.given += 1;
    yield word;
  }
}

/** The words that the sources of a deck give next, as many as `limit` and in the order the deck wants them. Without the
 * ones that are `taken`, which these join. */
export async function wordsOfDeck(
  giving: Giving,
  deckId: number,
  newOrder: StudyOptions['newOrder'],
  limit: number,
  taken: Set<number>,
): Promise<SourceWord[]> {
  const sources = giving.sources.get(deckId) ?? [];
  const out: SourceWord[] = [];
  const add = (words: Iterable<SourceWord>) => {
    for (const word of words) {
      if (out.length >= limit) return;
      if (taken.has(word.wordId)) continue;
      taken.add(word.wordId);
      out.push(word);
    }
  };
  if (limit <= 0 || sources.length === 0) return out;
  // Whatever is taken already, there are as many as it needs.
  const enough = limit + taken.size;
  if (sources.length === 1 || newOrder === 'list') {
    for (const source of sources) {
      if (out.length >= limit) break;
      add(await giving.wordsOf(source, enough));
    }
    return out;
  }
  const words = await Promise.all(sources.map((source) => giving.wordsOf(source, enough)));
  if (newOrder === 'turns') {
    const given = await giving.givenToday();
    // The ones that a page holds have taken a turn, each of the first source that has it.
    const held = new Set<number>();
    const lists = sources.map((source, i) => {
      const own = words[i] ?? [];
      const here = own.filter(({ wordId }) => taken.has(wordId) && !held.has(wordId));
      for (const { wordId } of here) held.add(wordId);
      const left = own.filter(({ wordId }) => !taken.has(wordId));
      return { words: left, given: (given.get(source.id) ?? 0) + here.length };
    });
    add(inTurns(lists));
    return out;
  }
  // A word of two sources is of the first one.
  const all = new Map<number, SourceWord>();
  for (const word of words.flat()) if (!all.has(word.wordId)) all.set(word.wordId, word);
  const ids = [...all.keys()];
  add((newOrder === 'common' ? await mostSaid(ids) : atRandom(ids, deckId)).flatMap((id) => all.get(id) ?? []));
  return out;
}

/** A word to begin with, in the deck that it is for. */
export interface NewWord {
  writing?: boolean;
  deckId: number | null;
  wordId: number;
  /** Null for one that the reader saved by hand. */
  sourceId: number | null;
  segmentId: number | null;
  /** The card of one that they saved. */
  row: StudyCardRow | null;
}

/** New words, taken for one day after another. Each one is of the first deck that takes it. */
export interface Supply {
  /** So many more of a deck: the ones saved by hand before `at`, and then the ones of its sources. */
  take: (deckId: number | null, room: number, at?: number) => Promise<NewWord[]>;
  /** How many of the saved ones are left there. */
  savedLeft: (deckId: number | null, at: number) => number;
  /** These were only looked at, and can be taken again. */
  putBack: (words: readonly NewWord[]) => void;
}

/** The words saved by hand that wait for their first review, by deck: as many as each one can bring in these days, and
 * `more`. */
async function savedWords(
  db: DataSource,
  userId: number,
  day: Day,
  { have, days, more }: { have: readonly number[]; days: number; more: number },
) {
  const { settings, decks, by } = day;
  const most = Math.max(settings.newPerDay, ...decks.map(({ id }) => by.settingsOf(id).newPerDay)) * days;
  const extra = more + Math.max(0, ...Object.values(extraNewOn(settings, todayOf(settings))));
  const rows: StudyCardRow[] = await db.query(
    `SELECT ${CARD_COLUMNS} FROM (
       SELECT c.*, row_number() OVER (PARTITION BY c.deck_id ORDER BY c.due_at > now(), c.created_at, c.id) AS place
         FROM "StudyCard" c
        WHERE c.user_id = $1 AND c.state = 0 AND c.due_at < $3 AND c.word_id <> ALL($2::int[])
          AND ${comesUp(settings)}
     ) c WHERE c.place <= $4 ORDER BY c.place`,
    [userId, have, startOfDay(settings, todayOf(settings) + days), most + extra],
  );
  const saved = new Map<number | null, StudyCardRow[]>();
  for (const row of rows) saved.set(row.deck_id, [...(saved.get(row.deck_id) ?? []), row]);
  return saved;
}

/** What there is to begin with in some days, and `more`, without the words that a page holds already. */
export async function loadSupply(
  db: DataSource,
  reader: StudyReader,
  vocabulary: CachedUserVocabulary,
  day: Day,
  { have = [], days = 1, more = 0 }: { have?: readonly number[]; days?: number; more?: number } = {},
): Promise<Supply> {
  const [giving, saved] = await Promise.all([
    loadGiving(db, reader, vocabulary, day.settings),
    savedWords(db, reader.id, day, { have, days, more }),
  ]);
  const taken = new Set(have);
  const waits = (deckId: number | null, at: number) =>
    (saved.get(deckId) ?? []).filter((row) => row.due_at.getTime() <= at && !taken.has(row.word_id));
  return {
    savedLeft: (deckId, at) => waits(deckId, at).length,
    putBack(words) {
      for (const { wordId } of words) taken.delete(wordId);
    },
    async take(deckId, room, at = Date.now()) {
      const words: NewWord[] = [];
      for (const row of waits(deckId, at)) {
        if (words.length >= room) return words;
        // Two readings of a word are two cards, and one of them is enough for a day.
        if (taken.has(row.word_id)) continue;
        taken.add(row.word_id);
        words.push({ deckId, wordId: row.word_id, sourceId: row.source_id, segmentId: row.segment_id, row });
      }
      if (deckId === null) return words;
      const { newOrder } = day.by.settingsOf(deckId).options;
      const given = await wordsOfDeck(giving, deckId, newOrder, room - words.length, taken);
      return [...words, ...given.map((word) => ({ ...word, deckId, row: null }))];
    },
  };
}

/** The decks in the order they give their words. The cards of none go last. */
export const inOrder = (decks: readonly DeckRow[]): Array<number | null> => [...decks.map(({ id }) => id), null];

/** What is left of the new words of today, once a page has the `held` ones. */
const leftBeside = (day: Day, held: ReadonlyMap<number | null, number>): number =>
  newLeftToday(day) - [...held.values()].reduce((sum, count) => sum + count, 0);

/** The new words left for today. The first deck brings as many as it can, and the next ones what the day still has room
 * for. `held` are the ones of each deck that a page has already. With `only`, the ones of that deck: it has the whole
 * room of the day, wherever it stands. */
export async function newWordsToday(
  supply: Supply,
  day: Day,
  held: ReadonlyMap<number | null, number> = new Map(),
  only: number | null = null,
): Promise<NewWord[]> {
  const order = inOrder(day.decks);
  // The ones after it take no word that it has.
  const decks = only === null ? order : order.slice(0, order.indexOf(only) + 1);
  const all = leftBeside(day, held);
  const words: NewWord[] = [];
  for (const deckId of decks) {
    const room = Math.min(newToday(day, deckId) - (held.get(deckId) ?? 0), only === null ? all - words.length : all);
    if (room > 0) words.push(...(await supply.take(deckId, room)));
  }
  return only === null ? words : words.filter(({ deckId }) => deckId === only);
}

/** How many new words each deck would bring now if the reader opened that one: the same as a session of it. Together they
 * can be more than the day has. The `supply` keeps them all. */
export async function newWordsOfEach(supply: Supply, day: Day): Promise<ReadonlyMap<number | null, number>> {
  const each = new Map<number | null, number>();
  const seen: NewWord[] = [];
  for (const deckId of inOrder(day.decks)) {
    const room = newToday(day, deckId);
    const words = room > 0 ? await supply.take(deckId, room) : [];
    each.set(deckId, words.length);
    seen.push(...words);
  }
  supply.putBack(seen);
  return each;
}

/** The new words that come later today, in the decks that bring none until their reviews are done, once the ones of `now`
 * have taken theirs. The `supply` has given those already. */
export async function newWordsLater(
  supply: Supply,
  day: Day,
  held: ReadonlyMap<number | null, number>,
  only: number | null,
  now: number,
): Promise<NewWord[]> {
  const all = leftBeside(day, held) - now;
  const words: NewWord[] = [];
  for (const deckId of only === null ? inOrder(day.decks) : [only]) {
    if (!opensToday(day, deckId)) continue;
    const room = Math.min(newLeftIn(day, deckId) - (held.get(deckId) ?? 0), all - words.length);
    if (room > 0) words.push(...(await supply.take(deckId, room)));
  }
  return words;
}

/** Words beyond the ones of today, about `count` among these decks: each is for the place of one of its deck that goes
 * without an answer. The `supply` has given the ones of today already. Two cards of one word never share a session, so a
 * word with another card that can still come up is left out. */
export async function wordsInReserve(
  db: DataSource,
  userId: number,
  supply: Supply,
  { settings }: Day,
  decks: ReadonlySet<number | null>,
  count: number,
): Promise<NewWord[]> {
  if (count === 0) return [];
  const words: NewWord[] = [];
  for (const deckId of decks) words.push(...(await supply.take(deckId, Math.ceil(count / decks.size))));
  const begun: Array<{ word_id: number }> = await db.query(
    `SELECT word_id FROM "StudyCard"
      WHERE user_id = $1 AND word_id = ANY($2::int[]) AND state > 0 AND removed_at IS NULL AND due_at < $3`,
    // Whoever goes ahead has the reviews of tomorrow too.
    [userId, words.map(({ wordId }) => wordId), startOfDay(settings, todayOf(settings) + 2)],
  );
  const comeUp = new Set(begun.map((row) => row.word_id));
  return words.filter(({ wordId }) => !comeUp.has(wordId));
}

/** The new words of a day to come, once the days before it have taken theirs. Not in the decks where too many reviews
 * will wait. */
export async function newWordsOn(
  supply: Supply,
  { by, decks }: { by: ByDeck; decks: readonly DeckRow[] },
  day: number,
  willStop: (deckId: number | null) => boolean,
): Promise<NewWord[]> {
  const order = inOrder(decks);
  const usual = by.settingsOf(null);
  const at = Date.parse(startOfDay(usual, day));
  const saved = order.reduce<number>((sum, deckId) => sum + supply.savedLeft(deckId, at), 0);
  const all = newLeftOf(usual, day, 0, saved);
  const words: NewWord[] = [];
  for (const deckId of order) {
    if (willStop(deckId)) continue;
    const own = newLeftOf(by.settingsOf(deckId), day, 0, supply.savedLeft(deckId, at));
    const room = Math.min(own, all - words.length);
    if (room > 0) words.push(...(await supply.take(deckId, room, at)));
  }
  return words;
}
