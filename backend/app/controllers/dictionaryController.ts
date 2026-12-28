import type {
  GetDictionaryKanji,
  GetDictionaryKanjiCustom,
  GetDictionaryKanjiIndex,
  GetDictionaryVocabulary,
  IdentifyDictionaryWord,
  ParseDictionarySentence,
  ReverseDictionaryLookup,
} from 'generated/routes/search';
import { AppDataSource } from '@config/database';
import { config } from '@config/config';
import { AccessDeniedError, InvalidRequestError, NotFoundError } from '@app/errors';
import { isInternalProxyRequest } from '@lib/internalProxy';
import { resolveOptionalSessionUserId as resolveSessionUserId } from '@app/middleware/authentication';
import { identifyWord, type DictionaryCandidate } from '@app/services/dictionary/identify';
import { customKanjiFor, enrichCandidatesWithCustomDictionaries } from '@app/services/dictionary/custom/lookup';
import { withPitchAudio } from '@app/services/dictionary/pitchAudio/audioUrl';
import { isSingleCharacter, kanjiCard, kanjiIndex, type KanjiCard } from '@app/services/dictionary/kanji';
import { jlptVocabulary, jlptVocabularyCounts } from '@app/services/dictionary/vocabulary';
import { segmentParser } from '@app/services/parser';
import { reverseLookup, reverseTerm } from '@app/services/dictionary/reverse';

const IDENTIFY_CACHE_MAX = 5_000;
const IDENTIFY_CACHE_TTL_MS = 30 * 60_000;
const KANJI_CACHE_MAX = 2_000;
const KANJI_CACHE_TTL_MS = 60 * 60_000;

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const identifyCache = new Map<string, CacheEntry<DictionaryCandidate[]>>();
const reverseCache = new Map<string, CacheEntry<DictionaryCandidate[]>>();
const kanjiCache = new Map<string, CacheEntry<KanjiCard | null>>();

function getCached<T>(cache: Map<string, CacheEntry<T>>, key: string): T | undefined {
  const entry = cache.get(key);
  if (!entry) return undefined;
  if (Date.now() >= entry.expiresAt) {
    cache.delete(key);
    return undefined;
  }
  cache.delete(key);
  cache.set(key, entry);
  return entry.value;
}

function setCached<T>(cache: Map<string, CacheEntry<T>>, key: string, value: T, maxSize: number, ttlMs: number): void {
  if (cache.has(key)) {
    cache.delete(key);
  } else if (cache.size >= maxSize) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, { value, expiresAt: Date.now() + ttlMs });
}

/** Clears the in-process dictionary LRU caches (called after weekly dictionary refresh and in tests). */
export function resetDictionaryCaches(): void {
  identifyCache.clear();
  reverseCache.clear();
  kanjiCache.clear();
}

/** Resolve the authenticated user ID when Nitro forwards a reader session cookie for custom dictionaries.
 *  Fails closed to `null` (anonymous JMdict-only answer) so an expired session never breaks word cards. */
async function resolveOptionalSessionUserId(req: Parameters<IdentifyDictionaryWord>[2]): Promise<number | null> {
  return resolveSessionUserId(req);
}

/** Our own dictionary's word lookup (task 40 + task 48). Only the frontend server calls it: it owns the shared cache
 * and the reader's provider choice, so a browser has no business here. */
export const identifyDictionaryWord: IdentifyDictionaryWord = async ({ query }, respond, req) => {
  if (!isInternalProxyRequest(req)) {
    throw new AccessDeniedError('This route is only callable by the Nadeshiko frontend server');
  }

  const identifyQuery = {
    lemma: query.lemma,
    surface: query.surface,
    reading: query.reading,
    pos: query.pos,
    locale: query.locale ?? ('en' as const),
  };

  const identifyKey = `${identifyQuery.lemma}\0${identifyQuery.surface ?? ''}\0${identifyQuery.reading ?? ''}\0${identifyQuery.pos ?? ''}\0${identifyQuery.locale}`;
  const cachedCandidates = getCached(identifyCache, identifyKey);

  const [candidates, userId] = await Promise.all([
    cachedCandidates !== undefined
      ? Promise.resolve(cachedCandidates)
      : identifyWord(AppDataSource, identifyQuery).then((res) => {
          setCached(identifyCache, identifyKey, res, IDENTIFY_CACHE_MAX, IDENTIFY_CACHE_TTL_MS);
          return res;
        }),
    resolveOptionalSessionUserId(req),
  ]);
  const enriched: Awaited<ReturnType<typeof enrichCandidatesWithCustomDictionaries>> = userId
    ? await enrichCandidatesWithCustomDictionaries(userId, identifyQuery, candidates)
    : { candidates, stackFingerprint: null, pending: false };

  return respond.with200().body({
    // After the merge, so a pattern from the reader's own pitch dictionary gets our clip too.
    candidates: await withPitchAudio(AppDataSource, config.R2_BASE_URL, enriched.candidates),
    ...(enriched.stackFingerprint ? { stackFingerprint: enriched.stackFingerprint } : {}),
    // Missing a dictionary that is indexing or still downloading: the frontend must not cache this answer.
    ...(enriched.pending ? { customDictionariesPending: true } : {}),
  });
};

/** Japanese words for an English meaning (task 62): `eat` gives 食べる, 食う… Server-only like the word lookup; the
 * frontend server caches it for every reader. */
export const reverseDictionaryLookup: ReverseDictionaryLookup = async ({ query }, respond, req) => {
  if (!isInternalProxyRequest(req)) {
    throw new AccessDeniedError('This route is only callable by the Nadeshiko frontend server');
  }
  const term = reverseTerm(query.query);
  if (!term) throw new InvalidRequestError('query must be an English word or short phrase');

  const locale = query.locale ?? 'en';
  const key = `${locale}:${term}`;
  let candidates = getCached(reverseCache, key);
  if (candidates === undefined) {
    candidates = await withPitchAudio(
      AppDataSource,
      config.R2_BASE_URL,
      await reverseLookup(AppDataSource, query.query, locale),
    );
    setCached(reverseCache, key, candidates, IDENTIFY_CACHE_MAX, IDENTIFY_CACHE_TTL_MS);
  }

  return respond.with200().body({ candidates });
};

/** The words of a sentence that is not ours, such as one of a book open in the reader. Server-only like the word lookup:
 * the frontend server limits how often a reader may ask. Never cached or stored: the text is the reader's. */
export const parseDictionarySentence: ParseDictionarySentence = async ({ body }, respond, req) => {
  if (!isInternalProxyRequest(req)) {
    throw new AccessDeniedError('This route is only callable by the Nadeshiko frontend server');
  }
  const [tokens = []] = await segmentParser.parse([body.sentence]);
  return respond.with200().body({ tokens });
};

/** One kanji's card (task 44), for the word card's kanji view. Server-only like the word lookup: the frontend server
 * caches it for every reader. */
export const getDictionaryKanji: GetDictionaryKanji = async ({ params, query }, respond, req) => {
  if (!isInternalProxyRequest(req)) {
    throw new AccessDeniedError('This route is only callable by the Nadeshiko frontend server');
  }
  if (!isSingleCharacter(params.character)) {
    throw new InvalidRequestError('character must be a single kanji');
  }

  const locale = query.locale ?? 'en';
  const related = query.related ?? 'short';
  const kanjiKey = `${params.character}\0${locale}\0${related}`;
  let card = getCached(kanjiCache, kanjiKey);
  if (card === undefined) {
    card = await kanjiCard(AppDataSource, params.character, locale, { related });
    setCached(kanjiCache, kanjiKey, card, KANJI_CACHE_MAX, KANJI_CACHE_TTL_MS);
  }
  if (!card) throw new NotFoundError(`No kanji card for ${params.character}`);

  return respond.with200().body(card);
};

/** Every jōyō and JLPT kanji with one reading and one meaning (task 44), for the kanji index page. Server-only: the
 * frontend server caches it for every reader. */
export const getDictionaryKanjiIndex: GetDictionaryKanjiIndex = async ({ query }, respond, req) => {
  if (!isInternalProxyRequest(req)) {
    throw new AccessDeniedError('This route is only callable by the Nadeshiko frontend server');
  }

  return respond.with200().body({ kanji: await kanjiIndex(AppDataSource, query.locale ?? 'en') });
};

/** Every word of one JLPT level with the word count of each level (task 57), for the vocabulary page. Server-only: the
 * frontend server caches it for every reader. */
export const getDictionaryVocabulary: GetDictionaryVocabulary = async ({ query }, respond, req) => {
  if (!isInternalProxyRequest(req)) {
    throw new AccessDeniedError('This route is only callable by the Nadeshiko frontend server');
  }

  const level = query.level ?? 'n5';
  const [words, counts] = await Promise.all([
    jlptVocabulary(AppDataSource, Number(level.slice(1)), query.locale ?? 'en'),
    jlptVocabularyCounts(AppDataSource),
  ]);
  return respond.with200().body({
    level,
    levels: counts.map(({ level: n, count }) => ({ level: `n${n}` as typeof level, count })),
    words,
  });
};

/** The reader's own kanji dictionaries for one kanji (task 48), the personal part of the kanji card. Separate from
 * `getDictionaryKanji` so that one stays cached for everyone; an anonymous reader gets an empty answer. */
export const getDictionaryKanjiCustom: GetDictionaryKanjiCustom = async ({ params }, respond, req) => {
  if (!isInternalProxyRequest(req)) {
    throw new AccessDeniedError('This route is only callable by the Nadeshiko frontend server');
  }
  if (!isSingleCharacter(params.character)) {
    throw new InvalidRequestError('character must be a single kanji');
  }

  const userId = await resolveOptionalSessionUserId(req);
  if (!userId) return respond.with200().body({ entries: [], frequencies: [] });

  const answer = await customKanjiFor(userId, params.character);
  return respond.with200().body({
    entries: answer.entries,
    frequencies: answer.frequencies,
    ...(answer.stackFingerprint ? { stackFingerprint: answer.stackFingerprint } : {}),
    ...(answer.pending ? { customDictionariesPending: true } : {}),
  });
};
