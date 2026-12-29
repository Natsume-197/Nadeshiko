/** Build language-aware queries with global leading-`-` exclusions, kanji matching that avoids kana homophones, and
 * media weights that affect `_score` only. */

import type { estypes } from '@elastic/elasticsearch';
import { excludedSearchLanguages, type SearchLanguage } from '@lib/searchLanguages';
import type { SearchRequestOutput, SearchFiltersOutput } from 'generated/outputTypes';
import type { ResolvedSearchFilters } from '@app/controllers/searchFilters';
import { SENTENCE_QUALITY } from './difficulty';
import { buildCommonFilters, expandContentRatingTerms } from './filterRegistry';
import { splitNegatedTerms } from './queryNegation';
import { toKatakana } from '@app/services/dictionary/import/entries';
import { plainQueryWords, splitQuotedJapanese, wordMatcher, type WordMatcher } from './wordForms';
import type { WordSearch } from './wordSearch';

enum InputScript {
  KANJI = 'kanji',
  KATAKANA = 'katakana',
  KANA = 'kana',
  ROMAJI = 'romaji',
}

interface ScriptBoostConfig {
  japanese: number;
  japaneseBaseform: number;
  japaneseNormalized: number;
  japaneseKana: number;
  english: number;
  spanish: number;
}

export type QueryParserMode = 'strict' | 'safe';

export type MatchMode = 'WORD' | 'EXACT' | 'CONTAINS';

/** `matchMode` wins; without it the older `exactMatch` flag picks between word and exact search. */
export function resolveMatchMode(query: { exactMatch?: boolean; matchMode?: MatchMode } | undefined): MatchMode {
  if (query?.matchMode) return query.matchMode;
  return query?.exactMatch ? 'EXACT' : 'WORD';
}

/**
 * Field names (`grammarPoints:x`), regexes, fuzzy and proximity (`~`), boosts and ranges reach fields and query types
 * the search does not offer, so they stay literal. Phrases, AND/OR/NOT, +/- and wildcards keep working. The backslash
 * is escaped too, so a reader's own `\:` cannot undo the escape.
 */
function escapeReservedSyntax(query: string): string {
  return query.replace(/[\\:/~^[\]{}]/g, '\\$&');
}

/** One Japanese term with a leading `*` (`*憬*`, `*憬`), the way readers spell "contains". */
const LEADING_WILDCARD_TERM = /^\*+[^\s*?"]*[぀-ヿ㐀-鿿][^\s*?"]*\**$/;

/**
 * Leading wildcards stay disabled in word search, so a query made only of such terms would fail and show nothing.
 * Read it as the contains search the reader meant instead.
 */
function isLeadingWildcardSearch(query: string): boolean {
  // NFKC first: a Japanese keyboard types the full-width `＊`.
  const terms = query.normalize('NFKC').trim().split(/\s+/).filter(Boolean);
  return terms.length > 0 && terms.every((term) => LEADING_WILDCARD_TERM.test(term));
}

const TRANSLATION_FIELDS = [
  ['ES', 'textEs', 'textEs.exact', 'spanish'],
  ['EN', 'textEn', 'textEn.exact', 'english'],
] as const;

/** Use a small multiplicative preferred-title weight so it can break near ties while report penalties still demote a
 * reported title. */
const PREFERRED_MEDIA_SCORE_WEIGHT = 1.15;

/**
 * What a line that is not a good example sentence keeps of its score (see `SENTENCE_QUALITY`). Measured on a local
 * index with the most common searches: 16% of the first three results were such lines without the weights, 1% with them.
 * Lower weights gain little more and start to put a looser match above the sentence that has the reader's exact words.
 */
const FRAGMENT_SCORE_WEIGHT = 0.5;
const MARGINAL_SCORE_WEIGHT = 0.8;

/** Sort values for a segment without `difficulty`: past every real value (0–4030) in either direction. */
export const DIFFICULTY_MISSING_ASC = 32767;
export const DIFFICULTY_MISSING_DESC = -1;
/** `quality` sort value for a segment without tokens: with the fragments. */
export const QUALITY_MISSING = 2;

/** The parts of a media filter item that change what a stats query counts. */
function statsCacheMediaItem(m: {
  mediaPublicId: string;
  episodes?: number[];
  minEpisode?: number;
  maxEpisode?: number;
}) {
  return {
    mediaPublicId: m.mediaPublicId,
    episodes: m.episodes ? [...m.episodes].sort((a, b) => a - b) : undefined,
    minEpisode: m.minEpisode,
    maxEpisode: m.maxEpisode,
  };
}

export class SegmentQuery {
  static buildSearchMust(
    request: { query?: SearchRequestOutput['query']; filters: SearchFiltersOutput },
    parserMode: QueryParserMode,
    excludeLanguages?: readonly SearchLanguage[],
    wordSearch?: WordSearch,
  ): { must: estypes.QueryDslQueryContainer[]; isMatchAll: boolean; hasQuery: boolean } {
    const must: estypes.QueryDslQueryContainer[] = [];
    const searchTerm = request.query?.search;
    const isMatchAll = !searchTerm;
    const hasQuery = !!searchTerm;
    const hasLengthConstraints =
      request.filters?.segmentLengthChars?.min !== undefined || request.filters?.segmentLengthChars?.max !== undefined;

    if (isMatchAll) {
      if (!hasLengthConstraints) {
        must.push({
          function_score: {
            query: { match_all: {} },
            functions: [{ gauss: { characterCount: { origin: 27, scale: 6, decay: 0.5 } } }],
            score_mode: 'sum',
            boost_mode: 'replace',
          },
        });
      } else {
        must.push({ match_all: {} });
      }
    } else if (searchTerm) {
      const matchMode = resolveMatchMode(request.query);
      const exactMatch = matchMode === 'EXACT';
      const { positive, negatives } = splitNegatedTerms(searchTerm, exactMatch);

      // Exclusions go in first: buildSortAndRandomScore's caller pops the *last*
      // `must` entry to wrap it in a random_score, and that has to be the text query.
      if (negatives.length > 0) {
        must.push({
          bool: {
            must_not: negatives.map((term) =>
              SegmentQuery.buildMultiLanguage(term, false, parserMode, excludeLanguages, wordSearch),
            ),
          },
        });
      }

      // Nothing left but exclusions: every sentence, minus those (see `splitNegatedTerms`).
      const matched = positive
        ? SegmentQuery.buildTermQuery(positive, matchMode, parserMode, excludeLanguages, wordSearch)
        : { match_all: {} };
      must.push(SegmentQuery.withSentenceScoring(matched, hasLengthConstraints));
    }

    return { must, isMatchAll, hasQuery };
  }

  /** Contains mode, or a word search written the way readers spell "contains" (`*憬*`). */
  static searchesInsideWords(query: string, matchMode: MatchMode): boolean {
    return matchMode === 'CONTAINS' || (matchMode === 'WORD' && isLeadingWildcardSearch(query));
  }

  /** One unscored term for the batch word search (`/v1/search/words`), in the same three modes as the main search. */
  static buildTermQuery(
    term: string,
    matchMode: MatchMode,
    parserMode: QueryParserMode,
    excludeLanguages?: readonly SearchLanguage[],
    wordSearch?: WordSearch,
  ): estypes.QueryDslQueryContainer {
    return SegmentQuery.searchesInsideWords(term, matchMode)
      ? SegmentQuery.buildContains(term, parserMode)
      : SegmentQuery.buildMultiLanguage(term, matchMode === 'EXACT', parserMode, excludeLanguages, wordSearch);
  }

  /** Wrap the assembled query once so every scoring branch gets title weights; group demotions by tier and leave
   * explicit non-score sorts unchanged. */
  static applyMediaScoreWeights(
    query: estypes.QueryDslQueryContainer,
    weights: {
      demoted?: ReadonlyMap<number, number>;
      preferred?: ReadonlySet<number>;
    },
  ): estypes.QueryDslQueryContainer {
    const functions: estypes.QueryDslFunctionScoreContainer[] = [];

    // Bounded by the number of titles in the catalogue, so far below
    // `index.max_terms_count` (65,536) that no chunking is needed.
    for (const [weight, mediaIds] of groupMediaIdsByWeight(weights.demoted)) {
      functions.push({ filter: { terms: { mediaId: mediaIds } }, weight });
    }

    if (weights.preferred?.size) {
      functions.push({
        filter: { terms: { mediaId: [...weights.preferred] } },
        weight: PREFERRED_MEDIA_SCORE_WEIGHT,
      });
    }

    if (functions.length === 0) return query;

    // A preferred reported title gets the product of weights: softened, never rescued, because every demotion remains
    // below the preferred boost.
    return { function_score: { query, functions, score_mode: 'multiply', boost_mode: 'multiply' } };
  }

  /** @see buildCommonFilters in ./filterRegistry -- kept here so call sites stay put. */
  static buildCommonFilters(filters: ResolvedSearchFilters<SearchFiltersOutput>): {
    filter: estypes.QueryDslQueryContainer[];
    must_not: estypes.QueryDslQueryContainer[];
  } {
    return buildCommonFilters(filters);
  }

  static buildSortAndRandomScore(
    request: Pick<SearchRequestOutput, 'sort'>,
    filters: SearchFiltersOutput,
    isMatchAll: boolean,
  ): { sort: estypes.Sort; randomScoreQuery: estypes.QueryDslQueryContainer | null } {
    let sort: estypes.Sort = [];
    let randomScoreQuery: estypes.QueryDslQueryContainer | null = null;

    const useLengthScoring = filters.segmentLengthChars?.min === undefined;
    const sortMode = request.sort?.mode?.toLowerCase();

    if (sortMode === 'random') {
      const seed = request.sort?.seed ?? Math.floor(Date.now() / (1000 * 60 * 60 * 24));
      randomScoreQuery = {
        function_score: {
          functions: [{ random_score: { field: '_seq_no', seed } }],
          boost_mode: isMatchAll ? 'replace' : 'multiply',
        },
      };
      sort = [{ _score: { order: 'desc' } }, { characterCount: { order: 'asc', unmapped_type: 'short' } }];
    } else if (sortMode === 'time_asc') {
      sort = [{ episode: { order: 'asc' as estypes.SortOrder } }, { position: { order: 'asc' as estypes.SortOrder } }];
    } else if (sortMode === 'time_desc') {
      sort = [
        { episode: { order: 'desc' as estypes.SortOrder } },
        { position: { order: 'desc' as estypes.SortOrder } },
      ];
    } else if (sortMode === 'difficulty_asc' || sortMode === 'difficulty_desc') {
      const order: estypes.SortOrder = sortMode === 'difficulty_asc' ? 'asc' : 'desc';
      sort = [
        // Good full sentences first in both directions, then very short, long or stuttered ones, then fragments: so
        // "easiest first" does not open on bare 大丈夫 or 先生これ, nor "hardest first" on transcript paragraphs.
        // Missing (no tokens) counts as a fragment.
        { quality: { order: 'asc', missing: QUALITY_MISSING, unmapped_type: 'byte' } },
        // Unscored segments (no content word) sort last both ways. An explicit number rather than `_last`, which
        // Elasticsearch returns as Long.MIN/MAX: those overflow a JSON number and break the keyset cursor.
        {
          difficulty: {
            order,
            missing: order === 'asc' ? DIFFICULTY_MISSING_ASC : DIFFICULTY_MISSING_DESC,
            unmapped_type: 'short',
          },
        },
        { characterCount: { order, unmapped_type: 'short' } },
      ];
    } else if (!sortMode || sortMode === 'relevance') {
      if (isMatchAll && !useLengthScoring) {
        sort = [{ characterCount: { order: 'asc', unmapped_type: 'short' } }];
      } else {
        sort = [{ _score: { order: 'desc' } }, { characterCount: { order: 'asc', unmapped_type: 'short' } }];
      }
    } else {
      sort = [{ characterCount: { order: sortMode as estypes.SortOrder, unmapped_type: 'short' } }];
    }

    return { sort: SegmentQuery.withStableSortTieBreakers(sort), randomScoreQuery };
  }

  /**
   * Prefer lines that work as an example sentence: whole ones, of ordinary length. A reader who set a length range of
   * their own chose the length, so then only the fragments are held back (`MARGINAL` is mostly a matter of length).
   */
  private static withSentenceScoring(
    query: estypes.QueryDslQueryContainer,
    hasLengthConstraints: boolean,
  ): estypes.QueryDslQueryContainer {
    const functions: estypes.QueryDslFunctionScoreContainer[] = [
      { filter: { term: { quality: SENTENCE_QUALITY.FRAGMENT } }, weight: FRAGMENT_SCORE_WEIGHT },
    ];
    if (!hasLengthConstraints) {
      functions.unshift(
        { gauss: { characterCount: { origin: 27, offset: 10, scale: 15, decay: 0.5 } } },
        { filter: { term: { quality: SENTENCE_QUALITY.MARGINAL } }, weight: MARGINAL_SCORE_WEIGHT },
      );
    }
    return { function_score: { query, functions, score_mode: 'multiply', boost_mode: 'multiply' } };
  }

  /**
   * Each space-separated term matches if it sits inside one Japanese word (`糊` finds the Sudachi token `血糊`) or
   * as a Japanese phrase across words (`行っていた`, which is not one indexed term, so a wildcard alone returns
   * nothing). A `wildcard` query is not analyzed, so the term gets the NFKC normalization the index analyzer applies.
   * `*` at either end of a term is how readers already spell "contains" (`*憬*`), so it is dropped; any other `*`,
   * `?` or `\` is escaped and so taken literally. The phrase side is the Japanese half of an exact search
   * (`textJa` / baseform / normalized, and kana when the term is hiragana). Translations are not searched.
   */
  static buildContains(query: string, parserMode: QueryParserMode = 'strict'): estypes.QueryDslQueryContainer {
    const terms = query
      .normalize('NFKC')
      .split(/\s+/)
      .map((term) => term.replaceAll('"', '').replace(/^\*+|\*+$/g, ''))
      .filter(Boolean);

    const clauses = terms.map((term) => SegmentQuery.containsTerm(term, parserMode));

    const [only, ...rest] = clauses;
    if (!only) return { match_none: {} };
    if (rest.length === 0) return only;
    return { bool: { must: clauses } };
  }

  /** Wildcard inside one token, or the same Japanese phrase an exact search would use. */
  private static containsTerm(term: string, parserMode: QueryParserMode): estypes.QueryDslQueryContainer {
    return {
      bool: {
        should: [
          { wildcard: { textJa: { value: `*${term.replace(/[\\*?]/g, '\\$&')}*` } } },
          SegmentQuery.japaneseSurfacePhrase(term, parserMode),
        ],
        minimum_should_match: 1,
      },
    };
  }

  /** Quoted Japanese surface query: what exact mode matches on `textJa`, without the translation fields. */
  private static japaneseSurfacePhrase(term: string, parserMode: QueryParserMode): estypes.QueryDslQueryContainer {
    const boosts = SegmentQuery.getScriptBoosts(SegmentQuery.detectInputScript(term));
    const quoted = `"${term}"`;
    const surface = SegmentQuery.buildStringQuery({
      query: quoted,
      parserMode,
      analyzeWildcard: true,
      fields: [
        `textJa^${boosts.japanese}`,
        `textJa.baseform^${boosts.japaneseBaseform}`,
        `textJa.normalized^${boosts.japaneseNormalized}`,
      ],
      quoteAnalyzer: 'ja_surface_search_analyzer',
      defaultOperator: 'AND',
    });
    if (boosts.japaneseKana <= 0) return surface;
    return {
      dis_max: {
        queries: [
          surface,
          SegmentQuery.buildStringQuery({
            query: quoted,
            parserMode,
            fields: [`textJa.kana^${boosts.japaneseKana}`],
            analyzer: 'ja_kana_search_analyzer',
            defaultOperator: 'AND',
          }),
        ],
        tie_breaker: 0.1,
      },
    };
  }

  static buildMultiLanguage(
    query: string,
    exactMatch: boolean,
    parserMode: QueryParserMode = 'strict',
    excludeLanguages?: readonly SearchLanguage[],
    wordSearch?: WordSearch,
  ): estypes.QueryDslQueryContainer {
    const quoted = wordSearch && !exactMatch ? splitQuotedJapanese(query) : null;
    if (quoted) {
      const build = (text: string, exact: boolean) =>
        SegmentQuery.buildMultiLanguage(text, exact, parserMode, excludeLanguages, wordSearch);
      const [first, ...others] = [
        ...quoted.exact.map((phrase) => build(phrase, true)),
        ...(quoted.rest ? [build(quoted.rest, false)] : []),
      ];
      if (first) return others.length > 0 ? { bool: { must: [first, ...others] } } : first;
    }

    const queryText = exactMatch ? `"${query}"` : query;
    const boosts = SegmentQuery.getScriptBoosts(SegmentQuery.detectInputScript(query));
    const excludeSet = new Set<SearchLanguage>(excludeLanguages ?? []);

    const japaneseBaseQuery = SegmentQuery.buildStringQuery({
      query: queryText,
      parserMode,
      analyzeWildcard: true,
      fields: [
        `textJa^${boosts.japanese}`,
        `textJa.baseform^${boosts.japaneseBaseform}`,
        `textJa.normalized^${boosts.japaneseNormalized}`,
      ],
      quoteAnalyzer: 'ja_surface_search_analyzer',
      defaultOperator: 'AND',
    });

    const japaneseQuery: estypes.QueryDslQueryContainer = exactMatch
      ? japaneseBaseQuery
      : {
          bool: {
            must: [japaneseBaseQuery],
            should: [
              {
                match_phrase: {
                  textJa: { query, boost: 10 },
                },
              },
            ],
          },
        };

    const japaneseWords = wordSearch && SegmentQuery.buildJapaneseWords(query, exactMatch, parserMode, wordSearch);
    const languageQueries: estypes.QueryDslQueryContainer[] = [japaneseWords ?? japaneseQuery];

    if (!japaneseWords && boosts.japaneseKana > 0) {
      languageQueries.push(
        SegmentQuery.buildStringQuery({
          query: queryText,
          parserMode,
          fields: [`textJa.kana^${boosts.japaneseKana}`],
          analyzer: 'ja_kana_search_analyzer',
          defaultOperator: 'AND',
        }),
      );
    }

    for (const [language, field, exactField, boostKey] of TRANSLATION_FIELDS) {
      if (excludeSet.has(language)) continue;

      const boost = boosts[boostKey];
      if (exactMatch) {
        // A phrase, like the Japanese side: a plain match ORs the tokens, and the `.exact` analyzer splits Japanese
        // into single characters, so `若しかして` matched any translation quoting a `か`.
        languageQueries.push({ match_phrase: { [exactField]: { query, boost } } });
      } else {
        const baseQuery = SegmentQuery.buildStringQuery({
          query,
          parserMode,
          analyzeWildcard: true,
          fields: [`${field}^${boost}`, `${exactField}^1`],
          defaultOperator: 'AND',
          quoteFieldSuffix: '.exact',
        });
        languageQueries.push({
          bool: {
            must: [baseQuery],
            should: [{ match_phrase: { [exactField]: { query, boost: 10 } } }],
          },
        });
      }
    }

    return { dis_max: { queries: languageQueries, tie_breaker: 0.1 } };
  }

  /**
   * The Japanese side of a search on an index with the parser's words (`wordForms.ts`). Null when the query is not
   * plain Japanese words, which the analyzed text answers alone.
   */
  private static buildJapaneseWords(
    query: string,
    exactMatch: boolean,
    parserMode: QueryParserMode,
    wordSearch: WordSearch,
  ): estypes.QueryDslQueryContainer | null {
    const words = plainQueryWords(query);
    const [only] = words;
    if (only === undefined) return null;
    if (exactMatch) return SegmentQuery.exactJapanese(query, words.length === 1 ? only : undefined, wordSearch);

    const clauses = words.map((word) => SegmentQuery.wholeWord(word, parserMode, wordSearch));
    return { bool: { must: clauses, should: [{ match_phrase: { textJa: { query, boost: 10 } } }] } };
  }

  /** The text as typed, on word boundaries: no conjugation, reading or spelling variant, and no piece of a longer word. */
  private static exactJapanese(
    query: string,
    word: string | undefined,
    wordSearch: WordSearch,
  ): estypes.QueryDslQueryContainer {
    const phrase = { match_phrase: { 'textJa.whole': { query, boost: 10 } } };
    if (word === undefined) return phrase;
    const written = { term: { wordSurfaces: { value: word, boost: 10 } } };
    if (wordSearch.typeOf(word) !== 'word') return { dis_max: { queries: [written, phrase] } };

    // The analyzer also finds the word inside what the parser knows is another one (交通事故, いかにも). As in
    // `wholeWord`, a word in kana is never looked for in pieces.
    const inKanji = SegmentQuery.detectInputScript(word) === InputScript.KANJI;
    const found = inKanji ? phrase : { term: { 'textJa.whole': { value: word, boost: 10 } } };
    return {
      dis_max: { queries: [written, { bool: { must: [found], must_not: [{ term: { wordPieces: word } }] } }] },
    };
  }

  /**
   * One searched word. It matches the parser's word, or one whole token of the analyzed text. Its pieces, when the
   * analyzer cuts it, count only as far as they can still mean the word: anywhere for a text the dictionary does not
   * have (a conjugated form), in a row for a word with kanji or an expression, and not at all for a word in kana, whose
   * pieces are other words (むんず is not むん ... ず, ばきっと is not なければ きっと).
   */
  private static wholeWord(
    word: string,
    parserMode: QueryParserMode,
    wordSearch: WordSearch,
  ): estypes.QueryDslQueryContainer {
    const type = wordSearch.typeOf(word);
    const script = SegmentQuery.detectInputScript(word);
    const boosts = SegmentQuery.getScriptBoosts(script);
    const fields = [
      ['textJa', boosts.japanese],
      ['textJa.baseform', boosts.japaneseBaseform],
      ['textJa.normalized', boosts.japaneseNormalized],
    ] as const;
    const weighted = fields.map(([field, boost]) => `${field}^${boost}`);
    const queries: estypes.QueryDslQueryContainer[] = [
      { term: { wordForms: { value: word, boost: boosts.japaneseBaseform } } },
    ];

    const inKanji = script === InputScript.KANJI;
    const anywhere = type === undefined || (type === 'expression' && inKanji);
    if (anywhere) {
      queries.push(
        SegmentQuery.buildStringQuery({ query: word, parserMode, fields: weighted, defaultOperator: 'AND' }),
      );
    } else {
      queries.push(...fields.map(([field, boost]) => ({ term: { [field]: { value: word, boost } } })));
      if (inKanji || type === 'expression') {
        // The base forms leave out particles and endings, so ようです there would be any よう: they are only for an
        // expression that conjugates. The normalized text merges some too (だろう is だ): only for a word with kanji.
        const [asWritten, baseform, normalized] = weighted;
        const inARow = [
          asWritten,
          inKanji || wordSearch.conjugates(word) ? baseform : undefined,
          inKanji ? normalized : undefined,
        ].filter((field) => field !== undefined);
        queries.push({ multi_match: { query: word, type: 'phrase', fields: inARow } });
      }
      // The analyzed text holds the kanji of a word in kana (分かる for わかんない), and the reading of its stem alone.
      const kanji = inKanji ? [] : wordSearch.kanjiFor(word);
      if (kanji.length > 0) {
        for (const [field, boost] of fields.slice(1)) queries.push({ terms: { [field]: kanji, boost } });
      }
    }

    if (boosts.japaneseKana > 0) {
      queries.push(
        anywhere
          ? SegmentQuery.buildStringQuery({
              query: word,
              parserMode,
              fields: [`textJa.kana^${boosts.japaneseKana}`],
              analyzer: 'ja_kana_search_analyzer',
              defaultOperator: 'AND',
            })
          : { term: { 'textJa.kana': { value: toKatakana(word), boost: boosts.japaneseKana } } },
      );
    }
    return { dis_max: { queries, tie_breaker: 0.1 } };
  }

  /** Marks the words the word fields matched. Contains search never uses them. */
  static wordMatcher(
    query: { search?: string; exactMatch?: boolean; matchMode?: MatchMode } | undefined,
  ): WordMatcher | undefined {
    const matchMode = resolveMatchMode(query);
    if (!query?.search || SegmentQuery.searchesInsideWords(query.search, matchMode)) return undefined;
    return wordMatcher(query.search, matchMode === 'EXACT');
  }

  static buildUuidContext(
    mediaId: number,
    episode: number,
    rangeQuery: estypes.QueryDslQueryContainer,
    contentRating?: string[],
  ): estypes.QueryDslQueryContainer {
    const filter: estypes.QueryDslQueryContainer[] = [{ term: { mediaId } }, { term: { episode } }, rangeQuery];
    if (contentRating?.length) {
      filter.push({ terms: { contentRating: expandContentRatingTerms(contentRating) } });
    }
    return { bool: { filter } };
  }

  static buildSearchStatsCacheKey(
    request: {
      query?: { search?: string; exactMatch?: boolean; matchMode?: MatchMode };
      filters: SearchFiltersOutput;
    },
    parserMode: QueryParserMode,
  ): string {
    const f = request.filters;
    return JSON.stringify({
      parserMode,
      search: request.query?.search ?? null,
      matchMode: resolveMatchMode(request.query),
      status: SegmentQuery.normalizeStringArray(f.status),
      category: SegmentQuery.normalizeStringArray(f.category),
      excludedLanguages: excludedSearchLanguages(f.languages),
      contentRating: SegmentQuery.normalizeStringArray(f.contentRating),
      // Episode bounds are part of the key: the spoiler guard sends a different cut-off per reader.
      mediaInclude: f.media?.include?.map(statsCacheMediaItem) ?? null,
      mediaExclude: f.media?.exclude?.map(statsCacheMediaItem) ?? null,
      segmentLengthChars: f.segmentLengthChars ?? null,
      segmentDurationMs: f.segmentDurationMs ?? null,
      grammar: SegmentQuery.normalizeStringArray(f.grammar),
      grammarExclude: SegmentQuery.normalizeStringArray(f.grammarExclude),
      grammarWords: Object.entries(f.grammarWords ?? {}).sort(([a], [b]) => a.localeCompare(b)),
    });
  }

  private static detectInputScript(query: string): InputScript {
    if (/[\u4e00-\u9faf]/.test(query)) return InputScript.KANJI;
    if (/[\u3040-\u309f]/.test(query)) return InputScript.KANA;
    if (/[\u30a0-\u30ff]/.test(query)) return InputScript.KATAKANA;
    return InputScript.ROMAJI;
  }

  private static getScriptBoosts(detectedScript: InputScript): ScriptBoostConfig {
    const boostConfigs: Record<InputScript, ScriptBoostConfig> = {
      [InputScript.KANJI]: {
        japanese: 10,
        japaneseBaseform: 5,
        japaneseNormalized: 4,
        japaneseKana: 0,
        english: 1,
        spanish: 1,
      },
      [InputScript.KANA]: {
        japanese: 10,
        japaneseBaseform: 5,
        japaneseNormalized: 4,
        japaneseKana: 3,
        english: 1,
        spanish: 1,
      },
      [InputScript.KATAKANA]: {
        japanese: 10,
        japaneseBaseform: 5,
        japaneseNormalized: 4,
        japaneseKana: 0,
        english: 1,
        spanish: 1,
      },
      [InputScript.ROMAJI]: {
        japanese: 2,
        japaneseBaseform: 1,
        japaneseNormalized: 2,
        japaneseKana: 3,
        english: 10,
        spanish: 10,
      },
    };
    return boostConfigs[detectedScript];
  }

  private static withStableSortTieBreakers(sort: estypes.Sort): estypes.Sort {
    const sortArray: estypes.SortCombinations[] = Array.isArray(sort) ? [...sort] : [sort];
    const existingSortFields = new Set(
      sortArray.flatMap((item) => (item && typeof item === 'object' ? Object.keys(item) : [])),
    );

    const appendIfMissing = (field: string, spec: estypes.FieldSort) => {
      if (!existingSortFields.has(field)) {
        sortArray.push({ [field]: spec });
        existingSortFields.add(field);
      }
    };

    appendIfMissing('mediaId', { order: 'asc', unmapped_type: 'integer' });
    appendIfMissing('episode', { order: 'asc', unmapped_type: 'integer' });
    appendIfMissing('position', { order: 'asc', unmapped_type: 'integer' });

    return sortArray;
  }

  private static normalizeStringArray(values?: readonly string[]): string[] {
    if (!values || values.length === 0) return [];
    return [...new Set(values)].sort();
  }

  private static buildStringQuery({
    query,
    parserMode,
    fields,
    defaultOperator,
    analyzeWildcard = false,
    analyzer,
    quoteAnalyzer,
    quoteFieldSuffix,
  }: {
    query: string;
    parserMode: QueryParserMode;
    fields: string[];
    defaultOperator: estypes.QueryDslOperator;
    analyzeWildcard?: boolean;
    analyzer?: string;
    quoteAnalyzer?: string;
    quoteFieldSuffix?: string;
  }): estypes.QueryDslQueryContainer {
    if (parserMode === 'safe') {
      return {
        simple_query_string: {
          query,
          fields,
          analyzer,
          analyze_wildcard: analyzeWildcard,
          default_operator: defaultOperator,
          quote_field_suffix: quoteFieldSuffix,
        },
      };
    }

    return {
      query_string: {
        query: escapeReservedSyntax(query),
        analyze_wildcard: analyzeWildcard,
        allow_leading_wildcard: false,
        fuzzy_transpositions: false,
        fields,
        analyzer,
        default_operator: defaultOperator,
        quote_analyzer: quoteAnalyzer,
        quote_field_suffix: quoteFieldSuffix,
      },
    };
  }
}

/** Group ids by distinct weight and sort each group for stable, comparable emitted queries. */
function groupMediaIdsByWeight(weights: ReadonlyMap<number, number> | undefined): Map<number, number[]> {
  const byWeight = new Map<number, number[]>();
  if (!weights?.size) return byWeight;

  for (const [mediaId, weight] of weights) {
    const bucket = byWeight.get(weight);
    if (bucket) bucket.push(mediaId);
    else byWeight.set(weight, [mediaId]);
  }

  for (const bucket of byWeight.values()) bucket.sort((a, b) => a - b);

  return new Map([...byWeight].sort(([a], [b]) => a - b));
}
