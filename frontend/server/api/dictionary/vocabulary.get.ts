import { getQuery, type H3Event, setResponseHeader } from 'h3';
import { learnQuery, learnSearch } from '#shared/utils/learnSearch';
import { stableCacheKey } from '~~/server/utils/cacheKey';
import { logger } from '~~/server/utils/logger';
import { buildInternalBackendHeaders, internalBackendUrl } from '~~/server/utils/internalBackend';
import {
  VOCABULARY_LEVELS,
  type VocabularyLevel,
  type VocabularyWord,
  vocabularyLevel,
  vocabularyPage,
  vocabularyPageOf,
} from '~~/server/utils/vocabulary';
import {
  DICTIONARY_CACHE_SECONDS,
  type DictionaryLocale,
  dictionaryLocale,
  dictionaryUnavailable,
} from '~~/server/utils/dictionaryRoute';

// The JLPT vocabulary page (task 57): one page of a level's words, with how many words each level has; or, with `q`,
// the words of every level that match it, each with its level. Cached a day; the lists only change with a dictionary
// import or a frequency refresh.

const TIMEOUT_MS = 5000;

interface LevelList {
  levels: Array<{ level: VocabularyLevel; count: number }>;
  words: VocabularyWord[];
}

/** One level's whole list from the backend, cached so a search across levels does not refetch all five. */
const levelList = defineCachedFunction(
  async (locale: DictionaryLocale, level: VocabularyLevel): Promise<LevelList> => {
    const config = useRuntimeConfig();
    const answer = await $fetch<LevelList>(internalBackendUrl(config, '/v1/dictionary/vocabulary'), {
      query: { locale, level },
      headers: buildInternalBackendHeaders(config),
      timeout: TIMEOUT_MS,
    });
    return { levels: answer.levels, words: answer.words };
  },
  {
    name: 'vocabulary-level',
    swr: true,
    maxAge: DICTIONARY_CACHE_SECONDS,
    getKey: (locale: DictionaryLocale, level: VocabularyLevel) => stableCacheKey('vocabulary-level', locale, level),
  },
);

function input(event: H3Event): { locale: DictionaryLocale; level: VocabularyLevel; page: number; q: string } {
  const params = getQuery(event);
  return {
    locale: dictionaryLocale(params.locale),
    level: vocabularyLevel(params.level),
    page: vocabularyPage(params.page),
    q: learnQuery(params.q),
  };
}

const handler = defineEventHandler(async (event) => {
  const { locale, level, page, q } = input(event);
  try {
    let answer: { levels: LevelList['levels']; total: number; page: number; pages: number; words: unknown[] };
    if (q) {
      const lists = await Promise.all(VOCABULARY_LEVELS.map((id) => levelList(locale, id)));
      const all = lists.flatMap((list, index) =>
        list.words.map((word) => ({ ...word, level: VOCABULARY_LEVELS[index] as VocabularyLevel })),
      );
      const words = learnSearch(q, all, (word) => ({
        names: [word.headword, word.reading],
        meanings: [word.gloss],
      }));
      answer = { levels: lists[0]?.levels ?? [], total: words.length, page: 1, pages: 1, words };
    } else {
      const list = await levelList(locale, level);
      answer = { levels: list.levels, total: list.words.length, ...vocabularyPageOf(list.words, page) };
    }
    setResponseHeader(
      event,
      'cache-control',
      q ? 'public, max-age=3600' : `public, max-age=${DICTIONARY_CACHE_SECONDS}`,
    );
    return { level, query: q, ...answer };
  } catch (error: unknown) {
    logger.warn({ level, page, q, err: error }, 'Vocabulary lookup failed');
    throw dictionaryUnavailable(event, 'Dictionary temporarily unavailable');
  }
});

export default defineCachedEventHandler(handler, {
  swr: true,
  maxAge: DICTIONARY_CACHE_SECONDS,
  // Searches are not cached: readers type anything, and filtering the cached lists is cheap.
  shouldBypassCache: (event) => input(event).q !== '',
  getKey: (event) => {
    const { locale, level, page } = input(event);
    return stableCacheKey('vocabulary', locale, level, String(page));
  },
});
