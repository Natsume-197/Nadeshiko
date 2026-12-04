import { createError, getQuery, type H3Event, setResponseHeader } from 'h3';
import { learnQuery, learnSearch } from '#shared/utils/learnSearch';
import { stableCacheKey } from '~~/server/utils/cacheKey';
import { logger } from '~~/server/utils/logger';
import {
  type KanjiIndexEntry,
  kanjiIndexGrouping,
  kanjiIndexGroups,
  type KanjiIndexGrouping,
} from '~~/server/utils/kanjiIndex';
import { fetchKanjiIndexList } from '~~/server/utils/kanjiIndexList';
import {
  DICTIONARY_CACHE_SECONDS,
  type DictionaryLocale,
  dictionaryLocale,
  dictionaryUnavailable,
} from '~~/server/utils/dictionaryRoute';

// The kanji index page (task 44): one group of kanji at a time (JLPT N5, school grade 1, Kanken 10級, 5 strokes, …) with how many each
// group holds, so the page carries the group it shows and not all 2,383 kanji. Cached a day; the list only changes
// with a dictionary import.

/** The whole list, cached so each search does not ask the backend again. */
const kanjiList = defineCachedFunction((locale: DictionaryLocale) => fetchKanjiIndexList(locale), {
  name: 'kanji-index-list',
  swr: true,
  maxAge: DICTIONARY_CACHE_SECONDS,
  getKey: (locale: DictionaryLocale) => stableCacheKey('kanji-index-list', locale),
});

/** What the page shows of a kanji: every reading and meaning only serve the search. */
const shown = ({ readings: _readings, meanings: _meanings, ...kanji }: KanjiIndexEntry) => kanji;

function input(event: H3Event): { locale: DictionaryLocale; by: KanjiIndexGrouping; level: string | null; q: string } {
  const params = getQuery(event);
  return {
    locale: dictionaryLocale(params.locale),
    by: kanjiIndexGrouping(params.by),
    level: typeof params.level === 'string' && params.level ? params.level : null,
    q: learnQuery(params.q),
  };
}

const handler = defineEventHandler(async (event) => {
  const { locale, by, level, q } = input(event);
  try {
    const list = await kanjiList(locale);
    const groups = kanjiIndexGroups(list, by);
    const selected = groups.find((group) => group.id === level) ?? groups[0];
    if (!selected) throw createError({ statusCode: 404, statusMessage: 'No kanji' });
    setResponseHeader(
      event,
      'cache-control',
      q ? 'public, max-age=3600' : `public, max-age=${DICTIONARY_CACHE_SECONDS}`,
    );
    return {
      by,
      level: selected.id,
      query: q,
      groups: groups.map((group) => ({ id: group.id, count: group.kanji.length })),
      // A search looks through every kanji, whatever the group.
      kanji: (q
        ? learnSearch(q, list, (kanji) => ({ names: [kanji.character, ...kanji.readings], meanings: kanji.meanings }))
        : selected.kanji
      ).map(shown),
    };
  } catch (error: unknown) {
    if ((error as { statusCode?: number })?.statusCode === 404) throw error;
    logger.warn({ by, level, err: error }, 'Kanji index lookup failed');
    throw dictionaryUnavailable(event, 'Dictionary temporarily unavailable');
  }
});

export default defineCachedEventHandler(handler, {
  swr: true,
  maxAge: DICTIONARY_CACHE_SECONDS,
  // Searches are not cached: readers type anything, and filtering the list is cheap.
  shouldBypassCache: (event) => input(event).q !== '',
  getKey: (event) => {
    const { locale, by, level } = input(event);
    return stableCacheKey('kanji-index', locale, by, level ?? '');
  },
});
