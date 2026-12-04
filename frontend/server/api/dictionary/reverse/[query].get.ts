import { createError, getQuery, getRouterParam, type H3Event, setResponseHeader } from 'h3';
import { brief, isEnglishWordQuery } from '#shared/utils/wordEntry';
import { stableCacheKey } from '~~/server/utils/cacheKey';
import type { Candidate } from '~~/server/utils/dictionary/types';
import {
  DICTIONARY_CACHE_SECONDS,
  type DictionaryLocale,
  dictionaryLocale,
  dictionaryUnavailable,
} from '~~/server/utils/dictionaryRoute';
import { buildInternalBackendHeaders, internalBackendUrl } from '~~/server/utils/internalBackend';
import { kanjiBriefs } from '~~/server/utils/kanjiBriefs';
import { logger } from '~~/server/utils/logger';

// The dictionary entry above an English search (`/search/eat`, task 62): the Japanese words that mean it, best
// first, in the same shape as the word entry (`word-entry/[word]`), so the same box shows it. `{ entry: null }` when
// no word means it, so that answer is cached too. Same for every reader: cached a day here and in the browser.

const TIMEOUT_MS = 3000;

/** How many of the matched sense's other meanings a chip shows: enough to tell 喫する ("drink, smoke") from 食う. */
const CHIP_MEANINGS = 2;

/** What sets a word apart from the search, from the sense that matched: its other meanings, without the one every
 * chip shares (喫する for `eat`: "drink, smoke"; いただく: "drink", not its first sense, "to receive"). Empty when the
 * sense says only the search (食う: "to eat"), null when no sense says it in so many words: the chip then shows the
 * word's first meaning. */
function matchedGloss(candidate: Candidate, query: string): string | null {
  const searched = wordsOf(query.replace(/^to /, '')).join(' ');
  const wanted = ` ${searched} `;
  const isSearch = (text: string) => wordsOf(text.replace(/^to /, '')).join(' ') === searched;
  const word = candidate as {
    entries?: Array<{ senses?: Array<{ definitions?: Array<{ lang?: string; text?: string }> }> }>;
  };
  const says = (text: string) => ` ${wordsOf(text).join(' ')} `.includes(wanted);
  for (const sense of (word.entries ?? []).flatMap((entry) => entry.senses ?? [])) {
    const english = (sense.definitions ?? []).flatMap((definition) =>
      definition.lang === 'en' && definition.text ? [definition.text] : [],
    );
    if (english.some(says)) {
      return english
        .filter((text) => !isSearch(text))
        .slice(0, CHIP_MEANINGS)
        .map((text) => text.replace(/^to /, ''))
        .join(', ');
    }
  }
  return null;
}

/** Lower-case words, for matching whole words: `eat` is in "to eat; to drink", not in "great". */
const wordsOf = (text: string): string[] =>
  text
    .toLowerCase()
    .split(/[^a-z0-9']+/)
    .filter(Boolean);

function input(event: H3Event): { query: string; locale: DictionaryLocale } | null {
  const query = getRouterParam(event, 'query')?.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!query || !isEnglishWordQuery(query)) return null;
  return { query, locale: dictionaryLocale(getQuery(event).locale) };
}

const handler = defineEventHandler(async (event) => {
  const request = input(event);
  if (!request) throw createError({ statusCode: 400, statusMessage: 'An English word is required' });

  const config = useRuntimeConfig();
  try {
    const answer = await $fetch<{ candidates: Candidate[] }>(internalBackendUrl(config, '/v1/dictionary/reverse'), {
      query: { query: request.query, locale: request.locale },
      headers: buildInternalBackendHeaders(config),
      timeout: TIMEOUT_MS,
    });
    setResponseHeader(event, 'cache-control', `public, max-age=${DICTIONARY_CACHE_SECONDS}`);
    const [entry = null, ...others] = answer?.candidates ?? [];
    const kanji = await kanjiBriefs([entry, ...others].flatMap((word) => (word ? [word.headword] : [])));
    const matched = (word: Candidate) => matchedGloss(word, request.query) ?? undefined;
    return {
      entry,
      entryMatched: entry ? matched(entry) : undefined,
      inflected: false,
      others: others.map((other) => ({ ...brief(other), matched: matched(other), entry: other })),
      kanji,
    };
  } catch (error: unknown) {
    const status = (error as { response?: { status?: number } })?.response?.status;
    logger.warn({ query: request.query, status, err: error }, 'Reverse dictionary lookup failed');
    // An outage is not an answer: never cache it.
    throw dictionaryUnavailable(event, 'Dictionary temporarily unavailable');
  }
});

export default defineCachedEventHandler(handler, {
  swr: true,
  maxAge: DICTIONARY_CACHE_SECONDS,
  getKey: (event) => {
    const request = input(event);
    return request ? stableCacheKey('reverse-entry-v2', request.locale, request.query) : 'invalid-query';
  },
});
