import { getQuery, type H3Event, setResponseHeader } from 'h3';
import { stableCacheKey } from '~~/server/utils/cacheKey';
import { DICTIONARY_CACHE_SECONDS, dictionaryUnavailable } from '~~/server/utils/dictionaryRoute';
import {
  fetchBackendGrammarIndex,
  GRAMMAR_LEVELS,
  type GrammarLevel,
  withGrammarNames,
} from '~~/server/utils/grammarDirectory';
import { logger } from '~~/server/utils/logger';

// The grammar index (task 57): one JLPT level's lessons by unit, with how many sentences each matches and the name
// each lesson's address uses. Shared by every reader and crawler, so cached for a day like the kanji index; the list
// only changes with a grammar import.

function level(event: H3Event): GrammarLevel {
  const value = String(getQuery(event).level ?? '').toUpperCase();
  return (GRAMMAR_LEVELS as readonly string[]).includes(value) ? (value as GrammarLevel) : 'N5';
}

const handler = defineEventHandler(async (event) => {
  try {
    const answer = withGrammarNames(await fetchBackendGrammarIndex(level(event)));
    setResponseHeader(event, 'cache-control', `public, max-age=${DICTIONARY_CACHE_SECONDS}`);
    return answer;
  } catch (error: unknown) {
    logger.warn({ err: error }, 'Grammar index lookup failed');
    throw dictionaryUnavailable(event, 'Grammar temporarily unavailable');
  }
});

export default defineCachedEventHandler(handler, {
  swr: true,
  // Development reads a fresh index on every request: points change while they are being written.
  maxAge: import.meta.dev ? 1 : DICTIONARY_CACHE_SECONDS,
  getKey: (event) => stableCacheKey('grammar-index', level(event)),
});
