import { parseStudyCardKey, targetCharacter, writingCue } from '@brigadasos/nadeshiko-shared/study';
import type { SourceOptions } from '@brigadasos/nadeshiko-shared/studyApi';
import type { estypes } from '@elastic/elasticsearch';
import { client, INDEX_NAME } from '@config/elasticsearch';
import { Media, type User } from '@app/models';
import type { SlimToken } from '@app/models/Segment';
import { hasKanji, toHiragana, toKatakana } from '@app/services/dictionary/import/entries';
import { UNUSUAL } from '@app/services/dictionary/jmdictTags';
import { loadWatchedMediaContext } from '@app/services/media/watchedMedia';
import { surfaceFurigana } from '@app/services/parser/furigana';
import { readerViewExclusions, type SegmentDocumentShape } from '@app/services/search/SegmentDocument';
import { isSuccessfulMsearchItem } from '@app/services/search/segmentDocument/errors';
import { DEFAULT_FILTERS } from '@app/services/search/segmentDocument/searchInputs';
import { SegmentQuery } from '@app/services/search/segmentDocument/SegmentQuery';
import { SegmentResponse } from '@app/services/search/segmentDocument/SegmentResponse';
import {
  isCountableToken,
  tokenAttributionCacheKey,
  type AttributableToken,
} from '@app/services/search/segmentDocument/wordAttribution';
import { attributeTokensOnDemand } from '@app/services/search/segmentDocument/wordAttributionLookup';
import type { CachedUserVocabulary } from '@app/services/vocabulary/types';
import { readerFilters } from '@app/services/wordWatches/counting';
import type { MediaOutput, SegmentOutput } from 'generated/outputTypes';
import { countedAs, spokenWord } from './spokenWords';
import { type Db } from './db';
import { isGuess, sayingUncounted, tokensOfUncounted, type UncountedWord, uncountedWords } from './uncountedWords';

/**
 * Which scene a card shows. Elasticsearch gives a random handful of good sentences that say the word; the choice among
 * them (quality, titles the reader watches, comprehension with Smart Search) is made here, so no per-reader
 * script runs over the corpus and a whole batch of cards is one round trip.
 */

/** Sentences sampled per word. Enough to find one the reader can follow, few enough to compare in memory. */
const SAMPLE_SIZE = 40;
/** Best candidates read in full per word: the first whose text really says the word is shown. */
const FINALISTS = 3;
/** Last reviews of a word whose scenes are not repeated while there are others. */
export const RECENT_SCENES = 5;
/** Written forms searched per word. */
const MAX_FORMS = 6;
const TEXT_FIELDS = ['textJa.baseform', 'textJa.normalized', 'textJa'] as const;
/** What it costs that the kanji of the word are not in the sentence: more than one unknown word. The index finds 姉 in
 * ねえ too, which is rarely her. */
const NOT_AS_WRITTEN = 5;

export interface StudyScene {
  segment: SegmentOutput;
  media: MediaOutput;
  /** Which tokens of the sentence are the word. */
  wordTokens: number[];
  /** Words of the sentence, besides this one, that the reader does not know. */
  unknown: number;
}

/** The title of the source of a card, for one that takes its scenes only from there, or from anywhere else. */
export interface SceneTitle {
  scenes: Exclude<SourceOptions['scenes'], 'any'>;
  mediaId: number;
  publicId: string;
}

export interface SceneRequest {
  key: string;
  wordId: number;
  /** Shown no matter what else exists: the scene it was saved from, a pinned one, or the one just seen. */
  segmentId?: number | null;
  /** Scenes shown lately, last first. */
  recent?: readonly number[];
  /** Changes the sample from one review to the next. */
  seed: number;
  /** Scenes to return, best first. */
  count?: number;
  /** Days between reviews of the card: the scene grows with the word. */
  days?: number;
  title?: SceneTitle;
}

export interface SceneReader {
  /** Smart Search access, resolved on the server. */
  personalized?: boolean;
  user: Pick<User, 'id' | 'preferences'>;
  vocabulary: Pick<CachedUserVocabulary, 'knownSet' | 'ignoredSet'>;
  /** Words they are learning well enough here to follow a sentence with them. */
  familiar: ReadonlySet<number>;
  /** Every title they take or took words from: a word of one is said there, however it is written. */
  studied?: ReadonlySet<number>;
}

/** What the search builds from a hit: the public shape plus our own id, which is not part of the API. */
type FoundSegment = SegmentOutput & { id: number };

interface Candidate {
  id: number;
  wordIds: number[];
  characters: number;
  quality: number;
  mediaId: number;
  durationMs: number;
}

interface Picked {
  request: SceneRequest;
  ids: number[];
  unknown: Map<number, number>;
}

/** Characters and characters a second that suit a word met for the first time, and one with three months between
 * reviews. In between, by the logarithm of its interval. */
const EASY = { characters: 11, speed: 4.5 };
const HARD = { characters: 20, speed: 6.5 };
const GROWN_DAYS = 90;
/** Less than an unknown word costs. */
const MOST_SIZE_COST = 2.9;
/** A scene of a show the reader watches is worth a little more. */
const WATCHED_WORTH = 2;

function sizeCost({ characters, durationMs }: Pick<Candidate, 'characters' | 'durationMs'>, days: number): number {
  const grown = Math.min(1, Math.log1p(Math.max(0, days)) / Math.log1p(GROWN_DAYS));
  const between = (of: 'characters' | 'speed') => EASY[of] + (HARD[of] - EASY[of]) * grown;
  const ideal = between('speed');
  const speed = durationMs > 0 ? (characters * 1000) / durationMs : ideal;
  const length = Math.max(0, Math.abs(characters - between('characters')) - 3) / 4;
  // Too fast is worse than too slow.
  const pace = speed > ideal ? (speed - ideal) * 0.8 : Math.max(0, ideal - 1.5 - speed) * 0.4;
  const fragment = characters < 7 ? (7 - characters) * 1.5 : 0;
  return fragment + Math.min(MOST_SIZE_COST, length + pace) + Math.max(0, characters - 40) / 4;
}

/** How little a sentence suits the reader; the lowest is shown. Unknown words weigh most: one new word at a time. */
export function sceneCost(
  scene: Omit<Candidate, 'wordIds'> & { unknown: number },
  watched: ReadonlySet<number>,
  recent: readonly number[],
  days = 0,
): number {
  const { quality, unknown } = scene;
  const seen = recent.indexOf(scene.id);
  return (
    Math.min(unknown, 6) * 3 +
    quality * 4 +
    sizeCost(scene, days) -
    (watched.has(scene.mediaId) ? WATCHED_WORTH : 0) +
    // Seen lately: only when there is nothing else, and then the one seen longest ago.
    (seen === -1 ? 0 : 1000 - seen)
  );
}

const SINGLE_KANJI_WORD = /^\p{Unified_Ideograph}$/u;
const KANJI_CHAR = /\p{Unified_Ideograph}/u;
const NAME_PREFIX = /(?:Mr|Ms|Mrs|Dr|Prof)\.?\s*$/i;
const NAME_SUFFIX = /^(?:さん|くん|君|ちゃん|様|さま|氏|殿)/u;

/** True when a bare single-kanji word appears standalone (not glued to adjacent kanji or a person honorific). */
function hasStandaloneKanji(text: string, word: string): boolean {
  let at = text.indexOf(word);
  while (at !== -1) {
    const before = at > 0 ? text[at - 1] : '';
    const after = at + word.length < text.length ? text[at + word.length] : '';
    const glued =
      Boolean((before && KANJI_CHAR.test(before)) || (after && KANJI_CHAR.test(after))) ||
      NAME_PREFIX.test(text.slice(Math.max(0, at - 8), at)) ||
      NAME_SUFFIX.test(text.slice(at + word.length, at + word.length + 4));
    if (!glued) return true;
    at = text.indexOf(word, at + word.length);
  }
  return false;
}

// A word shouted on its own, a broken subtitle, or a missing audio duration
// offers less context than a clear line. Keep these usable as a fallback.
function writingContextCost(text: string, word: string, durationMs: number): number {
  const surrounding = text.replaceAll(word, '').replace(/[^ぁ-ゖァ-ヶ\p{Unified_Ideograph}]/gu, '');
  const fragment = surrounding.length < 2 ? 6 : /(?:\.{3}|…|[!?！？]\s+|[-―]$)/u.test(text) ? 2 : 0;
  const dense = Math.max(0, (surrounding.match(/\p{Unified_Ideograph}/gu)?.length ?? 0) - 3);
  const gluedPenalty = SINGLE_KANJI_WORD.test(word) && !hasStandaloneKanji(text, word) ? 25 : 0;
  return fragment + Math.min(2, dense) + (text.includes(word) ? 0 : 1) + (durationMs > 0 ? 0 : 2) + gluedPenalty;
}

type Filters = Record<'filter' | 'must_not', estypes.QueryDslQueryContainer[]>;

/** The scenes that say a word. The text narrows it down; `wordIds`, which is not indexed, tells homographs apart among
 * those. When `requireWordId` is false (writing fallback for unattributed counters/numerals like 一つ, 十), `writingCue`
 * validates the exact surface and reading on the fetched tokens. */
const sayingWord = (
  wordId: number,
  forms: readonly string[],
  filters: Filters,
  requireWordId = true,
): estypes.QueryDslQueryContainer => ({
  bool: {
    filter: [
      ...filters.filter,
      {
        bool: {
          should: forms.flatMap((form) => TEXT_FIELDS.map((field) => ({ match_phrase: { [field]: form } }))),
          minimum_should_match: 1,
        },
      },
      ...(requireWordId && wordId > 0 ? [{ terms: { wordIds: countedAs(wordId) } }] : []),
    ],
    must_not: filters.must_not,
  },
});

/** The same for a word that `wordIds` never has. */
const sayingAsWritten = (word: UncountedWord, filters: Filters, reading?: string): estypes.QueryDslQueryContainer => ({
  bool: { filter: [...filters.filter, ...sayingUncounted(word, reading)], must_not: filters.must_not },
});

function sampleQuery(
  saying: estypes.QueryDslQueryContainer,
  seed: number,
  watched: ReadonlySet<number>,
  meanings: string[] = [],
): estypes.QueryDslQueryContainer {
  return {
    function_score: {
      query: saying,
      functions: [
        { random_score: { seed, field: '_seq_no' } },
        { filter: { term: { quality: 0 } }, weight: 1 },
        { filter: { range: { characterCount: { gte: 7, lte: 28 } } }, weight: 0.7 },
        // A dictionary match in the translation helps distinguish names from words, e.g. 月.
        ...(meanings.length
          ? [
              {
                filter: {
                  bool: {
                    _name: 'writingMeaning',
                    should: meanings.map((text) => ({ match_phrase: { textEn: text } })),
                    minimum_should_match: 1,
                  },
                },
                weight: 3,
              },
            ]
          : []),
        ...(watched.size > 0 ? [{ filter: { terms: { mediaId: [...watched] } }, weight: 0.5 }] : []),
      ],
      score_mode: 'sum',
      boost_mode: 'replace',
    },
  };
}

/** A handful of the sentences of `query`, with what it takes to choose one of them. */
const sampleSearch = (query: estypes.QueryDslQueryContainer, ...more: string[]) => ({
  size: SAMPLE_SIZE,
  track_total_hits: false,
  _source: ['textJa', ...more],
  docvalue_fields: ['wordIds', 'characterCount', 'quality', 'mediaId', 'durationMs'],
  query,
});

/** The scene that a card has already, whatever else there is. */
const chosenPick = (request: SceneRequest, id: number): Picked => ({ request, ids: [id], unknown: new Map() });

const pickOf = (request: SceneRequest, best: ReadonlyArray<Pick<Candidate, 'id'> & { unknown: number }>): Picked => ({
  request,
  ids: best.map(({ id }) => id),
  unknown: new Map(best.map(({ id, unknown }) => [id, unknown])),
});

const numbers = (fields: Record<string, unknown> | undefined, name: string): number[] => {
  const value = fields?.[name];
  return Array.isArray(value) ? value.map(Number) : [];
};

/**
 * How each word is written, the usual first. In kana many words are the same, and the parser sometimes takes one for
 * another: すみません for 住む. So a word that is written with kanji is only looked for with them.
 */
async function writtenForms(db: { query: (sql: string, params: unknown[]) => Promise<unknown> }, wordIds: number[]) {
  const forms = new Map<number, string[]>();
  for (const id of wordIds) if (id < 0) forms.set(id, [targetCharacter(id)]);
  const ids = wordIds.filter((id) => id > 0);
  if (!ids.length) return forms;
  const rows = (await db.query(
    `SELECT word_id, (array_agg(text ORDER BY common DESC, kana, idx))[1:${MAX_FORMS}] AS forms
       FROM (SELECT word_id, text, common, kana, idx,
                    bool_or(NOT kana AND NOT tags && $2::text[]) OVER (PARTITION BY word_id) AS "hasKanji"
               FROM dict.form WHERE word_id = ANY($1::int[]) AND active) form
      WHERE NOT kana OR NOT "hasKanji" OR EXISTS (
              SELECT 1 FROM dict.sense s
               WHERE s.word_id = form.word_id AND s.lang = 'eng' AND s.idx = 0 AND 'uk' = ANY(s.misc))
      GROUP BY word_id`,
    [ids, UNUSUAL],
  )) as Array<{ word_id: number; forms: string[] }>;
  for (const row of rows) forms.set(row.word_id, row.forms);
  return forms;
}

/** Whether a sentence has the kanji of a word, which keeps them however it ends: 付 for 付く. Any sentence will do for a
 * word that is also written in kana. */
function asWritten(forms: readonly string[]): (sentence: string) => boolean {
  if (!forms.every(hasKanji)) return () => true;
  const stems = forms.map((form) => form.replace(/\p{Script=Hiragana}+$/u, ''));
  return (sentence) => stems.some((stem) => sentence.includes(stem));
}

/** Our ids of the scenes that the site knows by their public one. */
export async function segmentIdsOf(db: Db, publicIds: Iterable<string>): Promise<Map<string, number>> {
  const wanted = [...new Set(publicIds)];
  if (wanted.length === 0) return new Map();
  const rows: Array<{ id: number; public_id: string }> = await db.query(
    `SELECT id, public_id FROM "Segment" WHERE public_id = ANY($1::varchar[])`,
    [wanted],
  );
  return new Map(rows.map((row) => [row.public_id, row.id]));
}

/** Which scenes a reader can be shown. */
async function scenesFor(
  user: SceneReader['user'],
  watched: Awaited<ReturnType<typeof loadWatchedMediaContext>>,
): Promise<Filters> {
  const filters = (await readerFilters(user.preferences)) ?? DEFAULT_FILTERS;
  const common = SegmentQuery.buildCommonFilters(filters);
  return {
    filter: common.filter,
    must_not: [...common.must_not, ...(await readerViewExclusions(filters)), ...watched.spoilerMustNot],
  };
}

/** The sources, of these, that say which title the scenes of their cards come from. */
export async function sceneTitles(
  db: Db,
  userId: number,
  sourceIds: Iterable<number | null>,
): Promise<Map<number, SceneTitle>> {
  const ids = [...new Set(sourceIds)].filter((id) => id !== null && id > 0);
  if (ids.length === 0) return new Map();
  const rows: Array<SceneTitle & { id: number }> = await db.query(
    `SELECT s.id, s.options->>'scenes' AS scenes, m.id AS "mediaId", m.public_id AS "publicId"
       FROM "StudySource" s JOIN "Media" m ON m.id = s.media_id
      WHERE s.user_id = $1 AND s.id = ANY($2::int[]) AND s.removed_at IS NULL AND s.options->>'scenes' IN ('only', 'not')`,
    [userId, ids],
  );
  return new Map(rows.map(({ id, ...title }) => [id, title]));
}

/** Whether a scene is from where its card takes them. */
export const isFrom = (title: SceneTitle, { media }: Pick<StudyScene, 'media'>): boolean =>
  (media.publicId === title.publicId) === (title.scenes === 'only');

function withTitle(filters: Filters, title?: SceneTitle): Filters {
  if (!title) return filters;
  const where = title.scenes === 'only' ? 'filter' : 'must_not';
  return { ...filters, [where]: [...filters[where], { term: { mediaId: title.mediaId } }] };
}

/** How many scenes there are for a card of this word. */
export async function countScenes(
  db: Parameters<typeof writtenForms>[0],
  user: SceneReader['user'],
  { wordId, reading, title }: { wordId: number; reading: string; title?: SceneTitle },
): Promise<number> {
  const [forms, watched] = await Promise.all([writtenForms(db, [wordId]), loadWatchedMediaContext(user.id)]);
  const written = forms.get(wordId) ?? [];
  if (written.length === 0) return 0;
  const filters = withTitle(await scenesFor(user, watched), title);
  const count = async (query: estypes.QueryDslQueryContainer) =>
    (await client.count({ index: INDEX_NAME, query })).count;
  const counted = await count(sayingWord(wordId, written, filters));
  const word = counted > 0 ? undefined : (await uncountedWords(db, [wordId])).get(wordId);
  return word ? count(sayingAsWritten(word, filters, reading)) : counted;
}

async function writingMeanings(db: Parameters<typeof writtenForms>[0], requests: readonly SceneRequest[]) {
  const ids = requests
    .filter((r) => !r.segmentId && r.wordId > 0 && parseStudyCardKey(r.key)?.kind === 'writing')
    .map((r) => r.wordId);
  const result = new Map<number, string[]>();
  if (!ids.length) return result;
  const rows = (await db.query(
    `SELECT word_id,glosses FROM dict.sense
    WHERE word_id=ANY($1::int[]) AND lang='eng' AND idx=0`,
    [ids],
  )) as Array<{ word_id: number; glosses: Array<{ text: string }> }>;
  for (const row of rows) {
    const terms = (row.glosses ?? [])
      .map((g) =>
        g.text
          .replace(/^to /, '')
          .replace(/ *\(.*/, '')
          .trim(),
      )
      .filter((text) => text.length >= 3 && text.length <= 35)
      .slice(0, 3);
    if (terms.length) result.set(row.word_id, terms);
  }
  return result;
}

/** Scenes for a batch of cards. A word with none is left out: its card shows the dictionary's example instead. One that
 * its own title never says in a scene that can be shown takes it from another. */
export async function pickScenes(
  db: Parameters<typeof writtenForms>[0],
  requests: readonly SceneRequest[],
  reader: SceneReader,
): Promise<Map<string, StudyScene[]>> {
  const scenes = await findScenes(db, requests, reader);
  const without = requests.filter(
    ({ key, segmentId, title }) => title?.scenes === 'only' && !segmentId && !scenes.has(key),
  );
  if (without.length === 0) return scenes;
  const others = await findScenes(
    db,
    without.map((request) => ({ ...request, title: undefined })),
    reader,
  );
  return new Map([...scenes, ...others]);
}

async function findScenes(
  db: Parameters<typeof writtenForms>[0],
  requests: readonly SceneRequest[],
  reader: SceneReader,
): Promise<Map<string, StudyScene[]>> {
  if (requests.length === 0) return new Map();
  const [forms, watched, meanings] = await Promise.all([
    writtenForms(db, [...new Set(requests.map((request) => request.wordId))]),
    loadWatchedMediaContext(reader.user.id),
    writingMeanings(db, requests),
  ]);
  const exclusions = await scenesFor(reader.user, watched);

  const shows = watched.watchedMediaIds;
  const sampled = requests.filter((request) => !request.segmentId && forms.get(request.wordId)?.length);
  const response =
    sampled.length === 0
      ? { responses: [] }
      : await client.msearch({
          index: INDEX_NAME,
          searches: sampled.flatMap((request) => [
            {},
            sampleSearch(
              sampleQuery(
                sayingWord(request.wordId, forms.get(request.wordId) ?? [], withTitle(exclusions, request.title)),
                request.seed,
                shows,
                meanings.get(request.wordId),
              ),
            ),
          ]),
        });

  const { knownSet, ignoredSet } = reader.vocabulary;
  const isKnown = (id: number) => knownSet.has(id) || ignoredSet.has(id) || reader.familiar.has(id);
  const unknownIn = (wordIds: readonly number[], wordId: number) =>
    wordIds.filter((id) => spokenWord(id) !== wordId && !isKnown(id) && !isKnown(spokenWord(id))).length;

  const picked: Picked[] = requests.flatMap((request) =>
    request.segmentId ? [chosenPick(request, request.segmentId)] : [],
  );
  const rankHits = (
    request: SceneRequest,
    item: estypes.MsearchResponseItem | undefined,
    uncounted?: UncountedWord,
  ) => {
    if (!isSuccessfulMsearchItem(item)) return [] as Array<Candidate & { unknown: number; cost: number }>;
    const recent = request.recent ?? [];
    const written = forms.get(request.wordId) ?? [];
    const isAsWritten = asWritten(written);
    const writing = parseStudyCardKey(request.key)?.kind === 'writing';
    const word = writing && request.wordId > 0 ? written.find(hasKanji) : undefined;
    const candidates = (item as estypes.SearchResponseBody).hits.hits.flatMap((hit) => {
      const candidate: Candidate = {
        id: Number(hit._id),
        wordIds: numbers(hit.fields, 'wordIds'),
        characters: numbers(hit.fields, 'characterCount')[0] ?? 0,
        quality: numbers(hit.fields, 'quality')[0] ?? 2,
        mediaId: numbers(hit.fields, 'mediaId')[0] ?? 0,
        durationMs: numbers(hit.fields, 'durationMs')[0] ?? 0,
      };
      const unknown = unknownIn(candidate.wordIds, request.wordId);
      const { textJa: text = '', tokens = [] } = (hit._source ?? {}) as Partial<SegmentDocumentShape>;
      const saying = uncounted && tokensOfUncounted(tokens, uncounted, parseStudyCardKey(request.key)?.reading);
      if (saying?.length === 0) return [];
      const cost =
        sceneCost({ ...candidate, unknown: reader.personalized ? unknown : 0 }, shows, recent, request.days) +
        (Array.isArray(hit.matched_queries) && hit.matched_queries.includes('writingMeaning') ? -9 : 0) +
        (isAsWritten(text) ? 0 : NOT_AS_WRITTEN) +
        (uncounted && isGuess(tokens, uncounted, saying ?? []) ? NOT_AS_WRITTEN : 0) +
        (word ? writingContextCost(text, word, candidate.durationMs) : 0);
      return [{ ...candidate, unknown, cost }];
    });
    candidates.sort((a, b) => a.cost - b.cost);
    return candidates.slice(0, Math.max(word ? 2 * FINALISTS : FINALISTS, (request.count ?? 1) + 2));
  };

  const picksAsWritten = async (cards: ReadonlyArray<{ request: SceneRequest; word: UncountedWord }>) => {
    const chosen = cards.flatMap(({ request }) => (request.segmentId ? [chosenPick(request, request.segmentId)] : []));
    const open = cards.filter(({ request }) => !request.segmentId);
    if (open.length === 0) return chosen;
    const { responses } = await client.msearch({
      index: INDEX_NAME,
      searches: open.flatMap(({ request, word }) => [
        {},
        sampleSearch(
          sampleQuery(
            sayingAsWritten(word, withTitle(exclusions, request.title), parseStudyCardKey(request.key)?.reading),
            request.seed,
            shows,
          ),
          'tokens',
        ),
      ]),
    });
    return [...chosen, ...open.map(({ request, word }, i) => pickOf(request, rankHits(request, responses[i], word)))];
  };

  // Writing cards for numerals/counters (e.g. 一つ, 十) may have zero `wordIds` hits because the
  // tokenizer skips attributing counters. Retry those 0-hit writing cards by exact surface phrase.
  const missedWriting: SceneRequest[] = [];
  sampled.forEach((request, i) => {
    const best = rankHits(request, response.responses[i]);
    if (
      !best.length &&
      request.wordId > 0 &&
      parseStudyCardKey(request.key)?.kind === 'writing' &&
      (forms.get(request.wordId) ?? []).some(hasKanji)
    ) {
      missedWriting.push(request);
      return;
    }
    picked.push(pickOf(request, best));
  });

  if (missedWriting.length) {
    const fallback = await client.msearch({
      index: INDEX_NAME,
      searches: missedWriting.flatMap((request) => [
        {},
        sampleSearch(
          sampleQuery(
            sayingWord(
              request.wordId,
              [(forms.get(request.wordId) ?? []).find(hasKanji) ?? ''].filter(Boolean),
              withTitle(exclusions, request.title),
              false,
            ),
            request.seed,
            shows,
            meanings.get(request.wordId),
          ),
        ),
      ]),
    });
    missedWriting.forEach((request, i) => {
      const best = rankHits(request, fallback?.responses?.[i]);
      if (best.length) picked.push(pickOf(request, best));
    });
  }

  const scenes = await readScenes(picked, exclusions, unknownIn, forms);

  // A number, or what is said on its own, is not among the words that a sentence has. In the scene that its card has
  // already it was not marked either.
  const unmarked = requests.filter(
    ({ key, wordId }) =>
      wordId > 0 && !scenes.get(key)?.[0]?.wordTokens.length && parseStudyCardKey(key)?.kind !== 'writing',
  );
  if (unmarked.length > 0) {
    const uncounted = await uncountedWords(db, [...new Set(unmarked.map(({ wordId }) => wordId))]);
    const lines = await picksAsWritten(
      unmarked.flatMap((request) => {
        const word = uncounted.get(request.wordId);
        return word ? [{ request, word }] : [];
      }),
    );
    for (const [key, list] of await readScenes(lines, exclusions, unknownIn, forms, uncounted)) scenes.set(key, list);
  }

  // A word taken from a title was found in one of its lines, but maybe only in kana (カメ for 亀) or cut in another way by
  // the index. That line is where the word comes from, so it is shown before saying that there is none.
  const { studied } = reader;
  const unseen = studied?.size
    ? requests.filter(
        (request) =>
          request.wordId > 0 &&
          !request.segmentId &&
          !scenes.has(request.key) &&
          parseStudyCardKey(request.key)?.kind !== 'writing',
      )
    : [];
  if (!studied || unseen.length === 0) return scenes;
  const { responses } = await client.msearch({
    index: INDEX_NAME,
    searches: unseen.flatMap(({ wordId, title }) => {
      const { filter, must_not } = withTitle(exclusions, title);
      return [
        {},
        sampleSearch({
          bool: {
            filter: [...filter, { terms: { mediaId: [...studied] } }, { terms: { wordIds: countedAs(wordId) } }],
            must_not,
          },
        }),
      ];
    }),
  });
  const lines = unseen.map((request, i) => pickOf(request, rankHits(request, responses[i])));
  for (const [key, list] of await readScenes(lines, exclusions, unknownIn, forms)) scenes.set(key, list);
  return scenes;
}

/** Which of these tokens are the word. `attributed` has the word that each one was found to be. */
export function tokensSaying(
  tokens: readonly AttributableToken[],
  attributed: ReadonlyMap<string, number | null>,
  wordId: number,
): number[] {
  const said = countedAs(wordId);
  const saying = tokens.flatMap((token, index) =>
    isCountableToken(token) && said.includes(attributed.get(tokenAttributionCacheKey(token)) ?? 0) ? [index] : [],
  );
  // Beside one with kanji, one in kana may be another word.
  const sure = saying.filter((index) => hasKanji(tokens[index]?.s ?? ''));
  return sure.length > 0 ? sure : saying;
}

/** These tokens with the word of a card read as the card says. The parser can only guess: for it 明日 is あす and
 * 日本 にっぽん. */
export function readAsCard<T extends Pick<SlimToken, 's' | 'd' | 'r' | 'f'>>(
  tokens: readonly T[],
  saying: readonly number[],
  reading: string,
): T[] {
  return tokens.map((token, index) => {
    if (!saying.includes(index) || token.s !== token.d || toHiragana(token.r) === reading) return token;
    const f = surfaceFurigana(token.s, { reading });
    return f ? { ...token, r: toKatakana(reading), f } : token;
  });
}

/** The picked scenes in full, each checked to really say its word. */
async function readScenes(
  picked: readonly Picked[],
  exclusions: Filters,
  unknownIn: (wordIds: readonly number[], wordId: number) => number,
  forms: ReadonlyMap<number, string[]>,
  uncounted?: ReadonlyMap<number, UncountedWord>,
): Promise<Map<string, StudyScene[]>> {
  const ids = [...new Set(picked.flatMap((pick) => pick.ids))];
  if (ids.length === 0) return new Map();
  const [found, mediaInfo] = await Promise.all([
    client.search<SegmentDocumentShape>({
      index: INDEX_NAME,
      size: ids.length,
      track_total_hits: false,
      query: {
        bool: { filter: [{ ids: { values: ids.map(String) } }, ...exclusions.filter], must_not: exclusions.must_not },
      },
    }),
    Media.getMediaInfoMap(),
  ]);
  const { segments, mediaMap } = SegmentResponse.buildSearchResultSegments(found, mediaInfo);
  const byId = new Map((segments as FoundSegment[]).map((segment) => [segment.id, segment]));
  const wordIdsOf = new Map(found.hits.hits.map((hit) => [Number(hit._id), hit._source?.wordIds ?? []]));
  const tokensOf = (segment: SegmentOutput) => (segment.textJa.tokens ?? []) as AttributableToken[];
  const attributed = picked.some(({ request }) => request.wordId > 0)
    ? await attributeTokensOnDemand(segments.flatMap(tokensOf))
    : new Map<string, number | null>();

  const scenes = new Map<string, StudyScene[]>();
  for (const { request, ids: candidates, unknown } of picked) {
    const { reading, kind } = parseStudyCardKey(request.key) ?? {};
    const list: StudyScene[] = [];
    const wordWriting = request.wordId > 0 && kind === 'writing';
    const word = wordWriting ? forms.get(request.wordId)?.find(hasKanji) : undefined;
    for (const id of candidates) {
      const segment = byId.get(id);
      const media = segment && mediaMap[segment.mediaPublicId];
      if (!segment || !media) continue;
      const glyph = request.wordId < 0 ? targetCharacter(request.wordId) : null;
      if (glyph && !segment.textJa.content.includes(glyph)) continue;
      const uncountedWord = uncounted?.get(request.wordId);
      let wordTokens = glyph
        ? (segment.textJa.tokens ?? []).flatMap((token, i) => (token.s.includes(glyph) ? [i] : []))
        : uncountedWord
          ? tokensOfUncounted(segment.textJa.tokens ?? [], uncountedWord, reading)
          : tokensSaying(tokensOf(segment), attributed, request.wordId);
      if (wordWriting && word && reading && !wordTokens.length) {
        wordTokens = (segment.textJa.tokens ?? []).flatMap((token, i) =>
          token.s === word && toHiragana(token.r) === reading ? [i] : [],
        );
      }
      if (
        wordWriting &&
        (!word ||
          !reading ||
          !writingCue(word, reading, segment.textJa.content, segment.textJa.tokens ?? [], wordTokens))
      )
        continue;
      // A scene the reader chose is shown even if the word cannot be marked in it.
      if (!glyph && wordTokens.length === 0 && !request.segmentId) continue;
      const { textJa } = segment;
      const tokens =
        !wordWriting && !glyph && !uncountedWord && reading && textJa.tokens
          ? readAsCard(textJa.tokens, wordTokens, reading)
          : textJa.tokens;
      list.push({
        segment: { ...segment, textJa: { ...textJa, tokens } },
        media,
        wordTokens,
        unknown: unknown.get(id) ?? unknownIn(wordIdsOf.get(id) ?? [], request.wordId),
      });
      if (list.length >= (request.count ?? 1)) break;
    }
    if (list.length > 0) scenes.set(request.key, list);
  }
  return scenes;
}
