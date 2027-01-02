import { isKanaTarget, kanjiTarget, targetCharacter } from '@brigadasos/nadeshiko-shared/study';
import { isKanaUnit, KANA_MARKS, kanaUnits } from '@brigadasos/nadeshiko-shared/studyKana';
import type { DataSource } from 'typeorm';
import {
  JLPT_LISTS,
  type SourceName,
  type KanjiSelection,
  type SourceOptions,
  type SourceWordsView,
  STARTER_LIST,
  type StudySource,
  type StudySourceKind,
  type StudySourceTarget,
  THEME_LISTS,
  WORD_KINDS,
  type WordKind,
} from '@brigadasos/nadeshiko-shared/studyApi';
import { client, INDEX_NAME } from '@config/elasticsearch';
import { logger } from '@config/log';
import { Collection, CollectionVisibility, Episode, Media } from '@app/models';
import { InvalidRequestError, NotFoundError } from '@app/errors';
import { Cache, createCacheNamespace } from '@lib/cache';
import { loadDerivationIndex } from '@app/services/dictionary/derivations';
import { kanjiFormSql, usuallyKanaSql } from '@app/services/dictionary/vocabulary';
import { hasPlus } from '@app/services/vocabulary/quota';
import { loadCurrentWordSets, loadWordSetsMap, type WordSetRecord } from '@app/services/vocabulary/wordSets';
import type { CachedUserVocabulary, VocabStateCode } from '@app/services/vocabulary/types';
import { isBegunState, VOCAB_STATE } from '@app/services/vocabulary/types';
import { episodeTimeline, titleCorpus, type TitleCorpus } from '@app/services/media/titleInsights';
import { smartSearchSemaphore } from '@app/services/search/segmentDocument/comprehensionFilter';
import type { Db } from './db';
import type { StudyReader } from './session';
import { type ShowEpisodes, studiedNow, viewOfEpisodes, withEpisodes } from './episodes';
import { optionsFor, readSourceOptions, wantedWords } from './sourceOptions';
import { selectHomophones, selectVocabulary, writingVocabulary } from './kanjiVocabulary';
import { kanaVocabulary, selectKana } from './kanaWords';
import { storedSentences, storyOf, wordsSaidIn } from './showSentences';
import { spokenWord } from './spokenWords';
import { textSentences } from './texts';
import { wordsInAnki } from './theirAnki';
import { whatTheyUnderstand } from './unlock';
import { wordsSaid } from './actions';
import { wordsOnCards } from './cards';
import { knownByCards, wordsNotKnown } from './vocabulary';
import { HOUR_MS } from '@brigadasos/nadeshiko-shared/studyDay';

/**
 * Where a reader's new words come from. A source is only a pointer (a list, an episode, a collection): its words are
 * worked out here, ordered by how often our scenes say them, and a card exists only once its word is reviewed.
 */

/** The lists offered for study. The rest of the word sets exist to mark words as known. */
const STUDY_LISTS: readonly string[] = [STARTER_LIST, ...JLPT_LISTS, ...THEME_LISTS];

/** Sources worked out at the same time: each one can be a search. */
const SOURCES_AT_ONCE = 4;
const MAX_COLLECTION_SEGMENTS = 5_000;

/** What a source points to. */
export interface SourceRef {
  kanji?: SourceName['kanji'];
  kind: StudySourceKind;
  word_set_id: number | null;
  /** Only so many words of its list: the most common ones of Japanese. Only decks of before have it. */
  first: number | null;
  media_id: number | null;
  episode: number | null;
  collection_id: number | null;
  text_id: number | null;
}

/** One with which of its words the reader wants, and in what order. */
export interface WantedSource extends SourceRef {
  options: SourceOptions;
  /** Of a show with more than one. */
  episodes?: ShowEpisodes;
}

export interface SourceRow extends WantedSource {
  id: number;
  deck_id: number;
  /** False while it is paused. */
  active: boolean;
}

/** Something made of sentences: a show, one episode of it, or a text of the reader's. */
export type StudyShow = { mediaId: number; episode: number | null } | { textId: number };

/** The words of a source, with what is known of each one at the same place of every list. */
export interface SourceWords {
  /** Dictionary ids in study order. */
  ids: number[];
  /** How many times it is said in the source, or in all our scenes for a list. */
  times: Uint32Array;
  /** 1 for the ones written in kana. */
  kana: Uint8Array;
  /** What it is, as its place in `WORD_KINDS`. */
  kinds: Uint8Array;
  /** Its place among the most common words of Japanese; 0 when it has none. */
  ranks: Uint32Array;
  /** The scene a word was saved with, for collections. */
  segments?: Map<number, number>;
}
const NO_WORDS: SourceWords = wordsAt({ ids: [], times: [], kana: [], kinds: [], ranks: [] }, []);

/** Those words, in this order. */
export function wordsAt(
  words: { ids: ArrayLike<number> } & Record<'times' | 'kana' | 'kinds' | 'ranks', ArrayLike<number>>,
  places: readonly number[],
): SourceWords {
  const at = (values: ArrayLike<number>) => places.map((place) => values[place] ?? 0);
  return {
    ids: at(words.ids),
    times: Uint32Array.from(at(words.times)),
    kana: Uint8Array.from(at(words.kana)),
    kinds: Uint8Array.from(at(words.kinds)),
    ranks: Uint32Array.from(at(words.ranks)),
  };
}

const SOURCE_WORDS = createCacheNamespace('studySourceWords', 500);

/** What the first thing that the dictionary says of a word makes it. */
const KIND_OF: ReadonlyArray<[RegExp, WordKind]> = [
  [/^n(-|$)/, 'noun'],
  [/^v/, 'verb'],
  [/^adj/, 'adjective'],
  [/^adv/, 'adverb'],
  [/^pn/, 'pronoun'],
  [/^exp/, 'expression'],
  [/^conj/, 'conjunction'],
  [/^int/, 'interjection'],
];
const kindOf = (pos: string | null): number =>
  WORD_KINDS.indexOf(KIND_OF.find(([test]) => test.test(pos ?? ''))?.[1] ?? 'other');

let scenes: { at: number; counts: Map<number, number> } | null = null;
let loadingScenes: Promise<Map<number, number>> | null = null;

export function resetStudySourceCaches(): void {
  scenes = null;
  loadingScenes = null;
  Cache.deleteWhere(SOURCE_WORDS, () => true);
  Cache.deleteWhere(WRITING_WORDS, () => true);
  Cache.deleteWhere(KANA_WORDS, () => true);
}

/** The words of a title are counted again: what its sentences say has changed. */
export function forgetShowWords(mediaId: number): void {
  Cache.deleteWhere(SOURCE_WORDS, (key) => key.startsWith(`media:${mediaId}:`));
}

async function countScenes(): Promise<Map<number, number>> {
  const res = await client.search({
    index: INDEX_NAME,
    size: 0,
    track_total_hits: false,
    query: { bool: { filter: [{ term: { status: 'ACTIVE' } }], must_not: [{ term: { recurringRepeat: true } }] } },
    aggs: { words: { terms: { field: 'wordIds', size: 65_000 } } },
  });
  return bucketCounts(res.aggregations?.words);
}

function bucketCounts(aggregation: unknown): Map<number, number> {
  const buckets = (aggregation as { buckets?: Array<{ key: number | string; doc_count: number }> } | undefined)
    ?.buckets;
  const counts = new Map<number, number>();
  for (const { key, doc_count } of buckets ?? []) {
    const wordId = spokenWord(Number(key));
    counts.set(wordId, (counts.get(wordId) ?? 0) + doc_count);
  }
  return counts;
}

/**
 * How many of our scenes say each word, refreshed twice a day behind the request that finds it old. It orders the
 * lists better than `dict.frequency`, which counts every homograph of a kana word (琴 for each こと) and particles.
 */
export async function sceneCounts(): Promise<ReadonlyMap<number, number>> {
  if (!scenes || Date.now() - scenes.at > 12 * HOUR_MS) {
    loadingScenes ??= countScenes()
      .then((counts) => {
        scenes = { at: Date.now(), counts };
        return counts;
      })
      .finally(() => {
        loadingScenes = null;
      });
  }
  if (scenes) {
    loadingScenes?.catch((error: unknown) => logger.warn({ err: error }, 'Could not refresh the scenes per word'));
    return scenes.counts;
  }
  try {
    return await (loadingScenes as Promise<Map<number, number>>);
  } catch (error) {
    logger.warn({ err: error }, 'Could not count the scenes per word; lists go by dictionary frequency');
    return new Map();
  }
}

/** Loads what every review needs and no reader has of their own, before the first of them asks for it. */
export async function prepareStudy(db: DataSource): Promise<void> {
  const [sets, said] = await Promise.all([
    loadWordSetsMap(db),
    sceneCounts(),
    loadDerivationIndex(db),
    Media.getMediaInfoMap(),
  ]);
  // Without them the lists would stay for hours in the order of the dictionary.
  if (said.size === 0) return;
  for (const set of sets.values()) if (STUDY_LISTS.includes(set.slug)) await listWords(db, set);
}

const CONTENT_POS = /^(?:n|v|adj|adv|pn|num)(?!.*(?:-suf|-pref)$)/;

interface WordTraits {
  id: number;
  pos: string[] | null;
  jlpt: boolean;
  rank: number | null;
  name: boolean;
  kana: boolean;
  /** The first part of speech of its first meaning. */
  first: string | null;
}

/** Whether a word makes a card on its own. Particles, endings and grammar expressions (のだ, には) do not, unless a
 * JLPT list has them. */
export function isStudyWord({ pos, jlpt, name }: Pick<WordTraits, 'pos' | 'jlpt' | 'name'>): boolean {
  if (jlpt) return true;
  if (name || !pos) return false;
  const content = pos.filter((tag) => CONTENT_POS.test(tag));
  // An expression that works as a verb is worth learning whole (気になる); the rest are grammar.
  return pos.includes('exp') ? content.some((tag) => tag.startsWith('v')) : content.length > 0;
}

/** What the dictionary says of some words. In kana are the ones that a card shows like that (`wordSummaries`). */
const lookUp = (db: Db, ids: readonly number[]): Promise<WordTraits[]> =>
  db.query(
    `SELECT w.id, w.source = 'jmnedict' AS name, j.word_id IS NOT NULL AS jlpt, f.rank,
            (SELECT array_agg(DISTINCT tag) FROM dict.sense s CROSS JOIN LATERAL unnest(s.pos) AS tag
              WHERE s.word_id = w.id AND s.lang = 'eng') AS pos,
            (SELECT s.pos[1] FROM dict.sense s
              WHERE s.word_id = w.id AND s.lang = 'eng' AND cardinality(s.pos) > 0 ORDER BY s.idx LIMIT 1) AS first,
            ${kanjiFormSql('w.id')} IS NULL OR ${usuallyKanaSql('w.id')} AS kana
       FROM dict.word w
       LEFT JOIN dict.jlpt j ON j.word_id = w.id
       LEFT JOIN dict.frequency f ON f.word_id = w.id
      WHERE w.id = ANY($1::int[]) AND w.active
        AND EXISTS (SELECT 1 FROM dict.form k WHERE k.word_id = w.id AND k.kana AND k.active)`,
    [ids],
  );

/** What the dictionary says of the words already looked up. Null for one that is not in it. */
export type KnownTraits = Map<number, WordTraits | null>;

/** The same, looking up only the words that are not among the `known`, which keep them. */
async function traitsOf(db: Db, ids: readonly number[], known: KnownTraits): Promise<WordTraits[]> {
  const unknown = ids.filter((id) => !known.has(id));
  if (unknown.length > 0) {
    const found = await lookUp(db, unknown);
    for (const id of unknown) known.set(id, null);
    for (const word of found) known.set(word.id, word);
  }
  return ids.flatMap((id) => known.get(id) ?? []);
}

/** Words in the order to learn them: the ones our scenes say most first. */
async function inStudyOrder(
  db: Db,
  counts: ReadonlyMap<number, number>,
  keepAll: boolean,
  known?: KnownTraits,
): Promise<SourceWords> {
  if (counts.size === 0) return NO_WORDS;
  const ids = [...counts.keys()];
  const words = (await (known ? traitsOf(db, ids, known) : lookUp(db, ids)))
    .filter((word) => (keepAll && !word.name) || isStudyWord(word))
    .sort(
      (a, b) =>
        (counts.get(b.id) ?? 0) - (counts.get(a.id) ?? 0) ||
        (a.rank ?? Number.POSITIVE_INFINITY) - (b.rank ?? Number.POSITIVE_INFINITY) ||
        a.id - b.id,
    );
  return {
    ids: words.map((word) => word.id),
    times: Uint32Array.from(words, (word) => counts.get(word.id) ?? 0),
    kana: Uint8Array.from(words, (word) => Number(word.kana)),
    kinds: Uint8Array.from(words, (word) => kindOf(word.first)),
    ranks: Uint32Array.from(words, (word) => word.rank ?? 0),
  };
}

const placesOf = (words: SourceWords): number[] => words.ids.map((_, place) => place);

/** The same words in the order of `ids`. */
function inOrderOf(words: SourceWords, ids: Iterable<number>): SourceWords {
  const placeOf = new Map(words.ids.map((id, i) => [id, i]));
  return wordsAt(
    words,
    [...ids].flatMap((id) => placeOf.get(id) ?? []),
  );
}

async function wordSetWords(db: Db, set: WordSetRecord): Promise<SourceWords> {
  const said = await sceneCounts();
  // A list made from corpus frequency holds particles and homographs that no scene really says.
  const byFrequency = Boolean(set.ruleJson?.maxFrequencyRank);
  const all = [...new Set(set.wordIds.map(spokenWord))];
  const ids = byFrequency && said.size > 0 ? all.filter((id) => said.has(id)) : all;
  const words = await inStudyOrder(db, new Map(ids.map((id) => [id, said.get(id) ?? 0])), !byFrequency);
  // Our own list says what to learn first, also of what the subtitles do not count: はい, 三.
  if (set.ruleJson?.starter) return inOrderOf(words, ids);
  if (!THEME_LISTS.some((slug) => slug === set.slug)) return words;
  // The dictionary has hundreds of each that nobody says.
  return wordsAt(
    words,
    placesOf(words).filter((place) => words.ranks[place]),
  );
}

/** The most common ones of those, in the same order. */
function mostCommon(words: SourceWords, first: number): SourceWords {
  const rankAt = (place: number) => words.ranks[place] || Number.POSITIVE_INFINITY;
  const chosen = placesOf(words)
    .sort((a, b) => rankAt(a) - rankAt(b) || a - b)
    .slice(0, first);
  return wordsAt(
    words,
    chosen.sort((a, b) => a - b),
  );
}

async function mediaWords(db: Db, mediaId: number, episode: number | null): Promise<SourceWords> {
  const res = await client.search({
    index: INDEX_NAME,
    size: 0,
    track_total_hits: false,
    query: {
      bool: {
        filter: [
          { term: { status: 'ACTIVE' } },
          { term: { mediaId } },
          ...(episode === null ? [] : [{ term: { episode } }]),
        ],
        must_not: [{ term: { recurringRepeat: true } }],
      },
    },
    aggs: { words: { terms: { field: 'wordIds', size: 20_000 } } },
  });
  return inStudyOrder(db, bucketCounts(res.aggregations?.words), false);
}

/** The same words, counted in the sentences of a title that is already read. `known` is for who goes over many titles, which
 * say mostly the same words. */
export function titleStudyWords(db: Db, { ids }: TitleCorpus, known?: KnownTraits): Promise<SourceWords> {
  const counts = new Map<number, number>();
  for (const id of ids) {
    const wordId = spokenWord(id);
    counts.set(wordId, (counts.get(wordId) ?? 0) + 1);
  }
  return inStudyOrder(db, counts, false, known);
}

async function textWords(db: Db, textId: number): Promise<SourceWords> {
  const counts = new Map<number, number>();
  for (const sentence of await textSentences(db, textId)) {
    for (const id of sentence) counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return inStudyOrder(db, counts, false);
}

async function collectionWords(db: Db, collectionId: number): Promise<SourceWords> {
  const items: Array<{ segment_id: number }> = await db.query(
    `SELECT segment_id FROM "CollectionSegment" WHERE collection_id = $1 ORDER BY position, id LIMIT $2`,
    [collectionId, MAX_COLLECTION_SEGMENTS],
  );
  if (items.length === 0) return NO_WORDS;
  const res = await client.search<{ wordIds?: number[] }>({
    index: INDEX_NAME,
    size: items.length,
    track_total_hits: false,
    query: { ids: { values: items.map((item) => String(item.segment_id)) } },
    _source: ['wordIds'],
  });
  const wordIdsOf = new Map(res.hits.hits.map((hit) => [Number(hit._id), hit._source?.wordIds ?? []]));
  const counts = new Map<number, number>();
  const segments = new Map<number, number>();
  for (const { segment_id } of items) {
    for (const id of new Set((wordIdsOf.get(segment_id) ?? []).map(spokenWord))) {
      counts.set(id, (counts.get(id) ?? 0) + 1);
      if (!segments.has(id)) segments.set(id, segment_id);
    }
  }
  const words = await inStudyOrder(db, counts, false);
  // A collection keeps the order its reader gave it, so its words come scene by scene.
  return { ...inOrderOf(words, segments.keys()), segments };
}

/** The words worth studying of a show or a text, the ones it says most first. */
export async function showWords(db: Db, show: StudyShow): Promise<SourceWords> {
  if ('textId' in show) {
    const { textId } = show;
    return Cache.getOrCompute(SOURCE_WORDS, `text:${textId}`, 6 * HOUR_MS, () => textWords(db, textId));
  }
  const { mediaId, episode } = show;
  const stored = await storedSentences(db, mediaId);
  if (stored) {
    if (episode === null) return stored.words;
    return Cache.getOrCompute(SOURCE_WORDS, `media:${mediaId}:${episode}:${stored.at}`, 6 * HOUR_MS, async () =>
      wordsSaidIn(stored, episode),
    );
  }
  // The program that reads the titles with our model is another process: what it changes is known by its date.
  const [read] = await db.query('SELECT read_at AS at FROM "WordModelTitle" WHERE media_id = $1', [mediaId]);
  return Cache.getOrCompute(
    SOURCE_WORDS,
    `media:${mediaId}:${episode ?? 'all'}:${read?.at?.getTime() ?? 0}`,
    6 * HOUR_MS,
    () => mediaWords(db, mediaId, episode),
  );
}

/** How long to wait for a free place to load the sentences of a show. */
const WAIT_MS = 2_000;

/** Reads the sentences of a show, a few at a time in all. */
export async function inFreePlace<T>(read: () => Promise<T>): Promise<T> {
  const slot = await smartSearchSemaphore.run(read, WAIT_MS);
  if (slot.busy) throw new Error('Too many shows are being read at once');
  return slot.value;
}

const WRITING_WORDS = createCacheNamespace('studyWritingVocabulary', 1);
async function vocabularyForKanji(
  db: DataSource,
  { characters, previous, skill, unit }: KanjiSelection,
): Promise<SourceWords> {
  const index = await Cache.getOrCompute(WRITING_WORDS, 'common', 6 * HOUR_MS, async () =>
    writingVocabulary(db, await sceneCounts()),
  );
  const ids =
    unit === 'homophones'
      ? await selectHomophones(db, index, characters, previous)
      : await selectVocabulary(db, index, characters, previous, skill);
  return {
    ids,
    ranks: Uint32Array.from(ids, (_, i) => i + 1),
    times: new Uint32Array(ids.length),
    kinds: new Uint8Array(ids.length),
    kana: new Uint8Array(ids.length),
  };
}

const KANA_WORDS = createCacheNamespace('studyKanaVocabulary', 1);
async function wordsForKana(db: DataSource, selection: KanjiSelection): Promise<SourceWords> {
  const index = await Cache.getOrCompute(KANA_WORDS, 'common', 6 * HOUR_MS, async () =>
    kanaVocabulary(db, await sceneCounts()),
  );
  const ids = await selectKana(db, index, selection);
  return {
    ids,
    ranks: Uint32Array.from(ids, (_, i) => i + 1),
    times: new Uint32Array(ids.length),
    kinds: new Uint8Array(ids.length),
    kana: new Uint8Array(ids.length),
  };
}

/** The same words by when each one comes up first. */
export async function storyWords(db: Db, show: StudyShow): Promise<Int32Array> {
  const stored = 'mediaId' in show ? await storedSentences(db, show.mediaId) : null;
  if (stored && 'mediaId' in show) return storyOf(stored, show.episode);
  async function said(): Promise<Iterable<number>> {
    if ('textId' in show) return (await textSentences(db, show.textId)).flat();
    const { mediaId, episode } = show;
    if (episode !== null) return (await episodeTimeline(mediaId, episode)).ids;
    return inFreePlace(async () => (await titleCorpus(mediaId)).ids);
  }
  const name = 'textId' in show ? `text:${show.textId}` : `media:${show.mediaId}:${show.episode ?? 'all'}`;
  return Cache.getOrCompute(SOURCE_WORDS, `story:${name}`, 6 * HOUR_MS, async () => {
    const [ids, { ids: study }] = await Promise.all([said(), showWords(db, show)]);
    const worth = new Set(study);
    const first = new Set<number>();
    for (const id of ids) if (worth.has(spokenWord(id))) first.add(spokenWord(id));
    return Int32Array.from(first);
  });
}

export function showOf({ kind, media_id, episode, text_id }: SourceRef): StudyShow | null {
  if (text_id !== null) return { textId: text_id };
  return media_id === null ? null : { mediaId: media_id, episode: kind === 'episode' ? episode : null };
}

const nameOfList = ({ id, revision }: WordSetRecord): string => `set:${id}:${revision}`;
const listWords = (db: Db, set: WordSetRecord): Promise<SourceWords> =>
  Cache.getOrCompute(SOURCE_WORDS, nameOfList(set), 6 * HOUR_MS, () => wordSetWords(db, set));

export async function sourceWords(db: DataSource, source: SourceRef): Promise<SourceWords> {
  const show = showOf(source);
  if (show) return showWords(db, show);
  if (source.kanji?.unit === 'kana') {
    const selection = source.kanji;
    const key = JSON.stringify([selection.characters, selection.skill]);
    return Cache.getOrCompute(SOURCE_WORDS, `kana:${key}`, 6 * HOUR_MS, () => wordsForKana(db, selection));
  }
  if (source.kanji?.unit === 'word' || source.kanji?.unit === 'homophones') {
    const selection = source.kanji;
    const key = JSON.stringify([selection.unit, selection.characters, selection.previous, selection.skill]);
    return Cache.getOrCompute(SOURCE_WORDS, `kanji:${key}`, 6 * HOUR_MS, () => vocabularyForKanji(db, selection));
  }
  if (source.kanji) {
    const { characters, skill } = source.kanji;
    const chars = Array.from(characters);
    const offset = Math.min(5, Math.floor(chars.length / 2));
    // Interleave skills, offset so recognition does not immediately give away the writing prompt.
    const ids =
      skill === 'both'
        ? chars.flatMap((c, i) => [
            kanjiTarget(c, 'writing'),
            kanjiTarget(chars[(i + offset) % chars.length] ?? c, 'recognition'),
          ])
        : chars.map((c) => kanjiTarget(c, skill));
    return {
      ids,
      ranks: Uint32Array.from(ids, (_, i) => i + 1),
      times: new Uint32Array(ids.length),
      kinds: new Uint8Array(ids.length),
      kana: new Uint8Array(ids.length),
    };
  }
  if (source.kind === 'word_set') {
    const set = (await loadWordSetsMap(db)).get(source.word_set_id ?? 0);
    if (!set) return NO_WORDS;
    const { first } = source;
    if (first === null) return listWords(db, set);
    return Cache.getOrCompute(SOURCE_WORDS, `${nameOfList(set)}:${first}`, 6 * HOUR_MS, async () =>
      mostCommon(await listWords(db, set), first),
    );
  }
  const id = source.collection_id ?? 0;
  return Cache.getOrCompute(SOURCE_WORDS, `collection:${id}`, 60_000, () => collectionWords(db, id));
}

/** The sources of the reader's decks, in the order they give their words. Someone else's collection is one only while it is
 * public. */
export async function loadSources(db: Db, userId: number, activeOnly = false): Promise<SourceRow[]> {
  const rows: Array<Omit<SourceRow, 'options'> & { options: unknown }> = await db.query(
    `SELECT s.id, s.deck_id, s.kind, s.word_set_id, s.first, s.media_id, s.episode, s.collection_id, s.text_id, s.active, s.kanji,
            s.options
       FROM "StudySource" s
       JOIN "StudyDeck" d ON d.id = s.deck_id AND d.removed_at IS NULL
       LEFT JOIN "Collection" c ON c.id = s.collection_id
      WHERE s.user_id = $1 AND s.removed_at IS NULL ${activeOnly ? 'AND s.active' : ''}
        AND (s.collection_id IS NULL OR c.user_id = $1 OR c.visibility = 'PUBLIC')
      ORDER BY d.position, d.id DESC, s.position, s.id`,
    [userId],
  );
  const sources = rows.map((row) => ({ ...row, options: readSourceOptions(row.options).options }));
  return withEpisodes(db, userId, sources);
}

/** The words of the lists that the reader's decks are for. */
export async function wordsOfLists(db: DataSource, userId: number): Promise<ReadonlySet<number>> {
  const lists = (await loadSources(db, userId)).filter(({ kind }) => kind === 'word_set');
  const words = await Promise.all(lists.map((list) => sourceWords(db, list)));
  return new Set(words.flatMap(({ ids }) => [...ids]));
}

/** Words the reader has in another tool (Anki, jpdb…), which no list offers again: the ones that they are `learning`
 * there, or have there as new or paused. And the ones that the deck of their Anki will bring one day. */
export async function studiedElsewhere(
  db: Db,
  userId: number,
): Promise<Record<'words' | 'learning' | 'coming', ReadonlySet<number>>> {
  const [rows, { begun, coming }] = await Promise.all([
    db.query(`SELECT word_ids, states FROM "UserVocabularySource" WHERE user_id = $1 AND source <> 'nadeshiko'`, [
      userId,
    ]) as Promise<Array<{ word_ids: number[]; states: VocabStateCode[] }>>,
    wordsInAnki(db, userId),
  ]);
  const words = new Set(begun);
  const learning = new Set(begun);
  for (const row of rows) {
    row.word_ids.forEach((id, i) => {
      const state = row.states[i] ?? VOCAB_STATE.UNKNOWN;
      if (isBegunState(state)) learning.add(id);
      if (isBegunState(state) || state === VOCAB_STATE.NEW || state === VOCAB_STATE.SUSPENDED) words.add(id);
    });
  }
  return { words, learning, coming: new Set(coming) };
}

/** How far the reader is with a word of a source: they do not want it, they knew it already, they learned it on a card, it
 * comes back after days, they have just begun with it or it waits for its turn on a card, or no card has it yet. */
export type WordStanding = 'out' | 'known' | 'mature' | 'young' | 'begun' | 'left';

/** Tells it of each word. One they learned here and then said they know is known, as in the list of cards. */
export async function wordStandings(
  db: Db,
  userId: number,
  vocabulary: Pick<CachedUserVocabulary, 'knownSet' | 'ignoredSet'>,
): Promise<(id: number, practice?: KanjiSelection['skill']) => WordStanding> {
  const [onCard, elsewhere, said, notKnown, heard] = await Promise.all([
    wordsOnCards(db, userId),
    studiedElsewhere(db, userId),
    wordsSaid(db, userId, VOCAB_STATE.KNOWN).then((ids) => new Set(ids)),
    wordsNotKnown(db, userId),
    knownByCards(db, userId),
  ]);
  const sayOf = (id: number) => {
    const says = onCard.reading.get(id);
    // They said that they do not know it, and have not answered it since.
    const isDenied = (notKnown.get(id) ?? 0) > (onCard.answeredAt.get(id) ?? 0);
    return says === 'mature' && isDenied ? 'young' : says;
  };
  const recognition = (id: number): WordStanding => {
    const says = sayOf(id);
    if (vocabulary.ignoredSet.has(id)) return 'out';
    // The profile has yet to hear of its last answers, or never will: it has no kanji.
    const isAhead = says !== undefined && says !== 'out' && heard.has(id) !== (says === 'mature');
    if (isAhead && !said.has(id)) return says;
    if (vocabulary.knownSet.has(id)) return says === 'mature' && !said.has(id) ? says : 'known';
    // They failed it later in another app.
    if (says === 'mature') return 'young';
    if (says) return says;
    if (elsewhere.learning.has(id)) return 'young';
    // What their Anki will bring is not left for a source.
    return elsewhere.words.has(id) || elsewhere.coming.has(id) ? 'begun' : 'left';
  };
  return (id, practice) => {
    if (id < 0 || !practice || practice === 'recognition') return recognition(id);
    const mark = onCard.writing.get(id);
    const writing = vocabulary.ignoredSet.has(id) ? 'out' : (mark ?? 'left');
    if (practice === 'writing') return writing;
    // A combined source is finished with a word only when both skills are settled.
    const reading = recognition(id);
    for (const stage of ['left', 'begun', 'young', 'mature'] as const) {
      if (reading === stage || writing === stage) return stage;
    }
    return reading;
  };
}

/** What names each of these sources. */
export async function nameSources(
  db: DataSource,
  sources: readonly SourceRef[],
): Promise<(source: SourceRef) => SourceName> {
  const [sets, media, collections, texts] = await Promise.all([
    loadWordSetsMap(db),
    Media.getMediaInfoMap(),
    db.query(`SELECT id, public_id, name FROM "Collection" WHERE id = ANY($1::int[])`, [
      sources.flatMap((source) => source.collection_id ?? []),
    ]) as Promise<Array<{ id: number; public_id: string; name: string }>>,
    db.query(`SELECT id, name FROM "StudyText" WHERE id = ANY($1::int[])`, [
      sources.flatMap((source) => source.text_id ?? []),
    ]) as Promise<Array<{ id: number; name: string }>>,
  ]);
  return (source) => {
    const title = media.results.get(source.media_id ?? 0);
    const collection = collections.find((item) => item.id === source.collection_id);
    const text = texts.find((item) => item.id === source.text_id);
    return {
      ...(source.kanji ? { kanji: source.kanji } : {}),
      ...(source.kind === 'word_set'
        ? { list: source.first === null ? sets.get(source.word_set_id ?? 0)?.slug : `common-${source.first}` }
        : {}),
      ...(title
        ? {
            media: {
              publicId: title.publicId,
              slug: title.slug ?? null,
              nameEn: title.nameEn,
              nameJa: title.nameJa,
              nameRomaji: title.nameRomaji,
              coverUrl: title.cover,
              category: title.category,
              episodes: title.episodeCount,
              film: isFilm(title),
            },
          }
        : {}),
      ...(source.kind === 'episode' ? { episode: source.episode ?? 0 } : {}),
      ...(collection ? { collection: { publicId: collection.public_id, name: collection.name } } : {}),
      ...(text ? { text } : {}),
    };
  };
}

/** How far a reader is through the words of a source that they want. */
export function viewOfWords(all: number, ids: readonly number[], standing: (id: number) => WordStanding) {
  const words: SourceWordsView = { all, total: ids.length, known: 0, mature: 0, young: 0, left: 0, out: 0 };
  for (const id of ids) {
    const how = standing(id);
    if (how !== 'begun') words[how] += 1;
  }
  return words;
}

/** How many kana of a course the reader reads, or writes when it teaches only that: its first card of each one. */
function viewOfKana(ids: readonly number[], standing: (id: number) => WordStanding) {
  const first = new Map<string, number>();
  for (const id of ids) if (isKanaTarget(id) && !first.has(targetCharacter(id))) first.set(targetCharacter(id), id);
  const learned = [...first.values()].filter((id) => !['begun', 'left'].includes(standing(id))).length;
  return { learned, total: first.size };
}

/** The sources of the reader's decks, with how far they are through each. */
export async function describeSources(
  db: DataSource,
  reader: StudyReader,
  vocabulary: CachedUserVocabulary,
): Promise<Array<StudySource & { deck: number }>> {
  const { id: userId } = reader;
  const sources = await loadSources(db, userId);
  if (sources.length === 0) return [];
  const [nameOf, standing, plus] = await Promise.all([
    nameSources(db, sources),
    wordStandings(db, userId, vocabulary),
    hasPlus(reader),
  ]);
  const understood = whatTheyUnderstand(db, userId, vocabulary);
  const views: Array<StudySource & { deck: number }> = [];
  for (let from = 0; from < sources.length; from += SOURCES_AT_ONCE) {
    const some = sources.slice(from, from + SOURCES_AT_ONCE).map(async (source) => {
      const now = studiedNow(optionsFor(plus, source));
      const { all, ids, practiceOf } = await wantedWords(db, userId, understood, now);
      const { id, deck_id: deck, kind, active, options } = source;
      return {
        id,
        deck,
        kind,
        active,
        options,
        words: viewOfWords(all, ids, (id) => standing(id, practiceOf(id))),
        ...(source.kanji?.unit === 'kana' && { kana: viewOfKana(ids, standing) }),
        ...viewOfEpisodes(source),
        ...nameOf(source),
      };
    });
    views.push(...(await Promise.all(some)));
  }
  return views;
}

export const isFilm = ({
  airingFormat,
  episodeCount,
}: {
  airingFormat?: string | null;
  episodeCount?: number | null;
}) => airingFormat === 'MOVIE' && episodeCount === 1;

const POINTS_NOWHERE = {
  word_set_id: null,
  first: null,
  media_id: null,
  episode: null,
  collection_id: null,
  text_id: null,
};

async function findList(db: DataSource, list: string): Promise<number> {
  if (!STUDY_LISTS.includes(list)) throw new InvalidRequestError('Unknown list');
  const sets = await loadCurrentWordSets(db, [list]);
  const set = [...sets.values()].find(({ slug }) => slug === list);
  if (!set) throw new NotFoundError('List not found');
  return set.id;
}

/** What a target points to, by our own ids. */
export async function findTarget(
  db: DataSource,
  userId: number,
  target: StudySourceTarget,
  preview = false,
): Promise<SourceRef> {
  const ref: SourceRef = { ...POINTS_NOWHERE, kind: target.kind };
  if (target.kind === 'kanji' && target.kanji.unit === 'kana') {
    const units = kanaUnits(target.kanji.characters).filter((unit) => isKanaUnit(unit) || KANA_MARKS.has(unit));
    if (!preview && !units.some(isKanaUnit)) throw new InvalidRequestError('No kana found');
    return { ...ref, kanji: { ...target.kanji, characters: [...new Set(units)].join('') } };
  }
  if (target.kind === 'kanji') {
    const { characters } = target.kanji;
    const rows: Array<{ character: string }> = await db.query(
      `SELECT character FROM dict.kanji WHERE character=ANY($1::text[])
         AND (cardinality(kun_readings) + cardinality(on_readings) + cardinality(meanings_en)) > 0`,
      [Array.from(characters)],
    );
    const valid = new Set(rows.map((row) => row.character));
    // A pasted list can repeat a character; each one is a single target.
    const selected = [...new Set(characters)].filter((c) => valid.has(c)).join('');
    if (!preview && !selected) throw new InvalidRequestError('No kanji found');
    const kanji = { ...target.kanji, characters: selected };
    if (
      !preview &&
      (kanji.unit === 'word' || kanji.unit === 'homophones') &&
      !(await vocabularyForKanji(db, kanji)).ids.length
    )
      throw new InvalidRequestError('No matching words for this selection');
    return { ...ref, kanji };
  }
  if (target.kind === 'word_set') return { ...ref, word_set_id: await findList(db, target.list) };
  if (target.kind === 'collection') {
    const collection = await Collection.findOne({
      where: { publicId: target.collection },
      select: { id: true, userId: true, visibility: true },
    });
    if (!collection || (collection.userId !== userId && collection.visibility !== CollectionVisibility.PUBLIC)) {
      throw new NotFoundError('Collection not found');
    }
    return { ...ref, collection_id: collection.id };
  }
  if (target.kind === 'text') {
    const rows: Array<{ id: number }> = await db.query(
      `SELECT id FROM "StudyText" WHERE id = $1 AND user_id = $2 AND cardinality(word_ids) > 0`,
      [target.text, userId],
    );
    if (rows.length === 0) throw new NotFoundError('Text not found');
    return { ...ref, text_id: target.text };
  }
  const title = await Media.findOne({
    where: { publicId: target.media },
    select: { id: true, airingFormat: true, episodeCount: true },
  });
  if (!title) throw new NotFoundError('Title not found');
  ref.media_id = title.id;
  if (target.kind === 'episode') {
    const isThere = await Episode.existsBy({ mediaId: title.id, episodeNumber: target.episode });
    if (!isThere) throw new NotFoundError('Episode not found');
    return { ...ref, episode: target.episode };
  }
  if (!isFilm(title)) return ref;
  // A film is its episode wherever it is added from, so it can be watched as one.
  const [only]: Array<{ episode_number: number }> = await db.query(
    `SELECT episode_number FROM "Episode" WHERE media_id = $1 ORDER BY num_segments DESC LIMIT 1`,
    [title.id],
  );
  return only ? { ...ref, kind: 'episode', episode: only.episode_number } : ref;
}
