/**
 * Single counting policy for Smart Search / "Sentences at your level" (task 56), shared by the Elasticsearch indexer
 * (`SegmentIndexer`) and the per-result i+N badge evaluator so both never disagree on the same sentence.
 *
 * Pure module: the caller loads `WordAttributionLookup` once and passes it in.
 */

import type { SlimToken } from '@app/models/Segment';
import { isName, scoreWord, type IdentifyQuery, type StoredWord } from '@app/services/dictionary/identify';
import { lookupKeys } from '@app/services/dictionary/import/entries';
import { isContentToken } from './difficulty';

export interface WordAttributionLookup {
  readonly words: ReadonlyMap<number, StoredWord>;
  readonly nameIds: ReadonlySet<number>;
  readonly lookup: ReadonlyMap<string, readonly number[]>;
  /** Shared token-tuple cache for the lifetime of this lookup snapshot. */
  readonly cache: Map<string, number | null>;
}

export const EMPTY_WORD_ATTRIBUTION_LOOKUP: WordAttributionLookup = {
  words: new Map(),
  nameIds: new Set(),
  lookup: new Map(),
  cache: new Map(),
};

const SKIP_PT = new Set(['pref', 'suf', 'prt', 'aux', 'intj']);
const SKIP_POS_LABEL = new Set(['Proper noun', 'Prefix', 'Suffix', 'Symbol']);
const SKIP_RAW_POS = new Set(['接頭辞', '接尾辞']);
/** Single-character hiragana tokens (ん, の, さ, っ, etc.) are virtually always grammar/fillers when mistagged as nouns. */
const SINGLE_HIRAGANA = /^[\p{Script=Hiragana}ー]$/u;

/**
 * Whether a token counts as a countable vocabulary word for i+N:
 * content words only (excludes particles, auxiliaries, punctuation, interjections, numbers, Latin-only),
 * and excludes prefixes, suffixes, single-hiragana fillers and parser-tagged proper nouns.
 */
export function isCountableToken(token: Pick<SlimToken, 's' | 'd' | 'r' | 'p' | 'kind' | 'pt' | 'posLabel'>): boolean {
  if (!isContentToken(token)) return false;
  if (SINGLE_HIRAGANA.test(token.d) && SINGLE_HIRAGANA.test(token.s)) return false;
  if (token.pt && SKIP_PT.has(token.pt)) return false;
  if (token.posLabel && SKIP_POS_LABEL.has(token.posLabel)) return false;
  if (SKIP_RAW_POS.has(token.p)) return false;
  return true;
}

/** Builds an in-memory attribution lookup from active JMdict words and `dict.lookup` rows. */
export function buildWordAttributionLookup(
  words: Iterable<StoredWord>,
  lookupRows: Iterable<{ key: string; word_id: number }>,
): WordAttributionLookup {
  const wordMap = new Map<number, StoredWord>();
  const nameIds = new Set<number>();

  for (const w of words) {
    if (w.source !== 'jmdict' || !w.active) continue;
    wordMap.set(w.id, w);
    if (isName(w)) nameIds.add(w.id);
  }

  const lookupMap = new Map<string, number[]>();
  for (const row of lookupRows) {
    if (!wordMap.has(row.word_id)) continue;
    let list = lookupMap.get(row.key);
    if (!list) {
      list = [];
      lookupMap.set(row.key, list);
    }
    list.push(row.word_id);
  }

  return { words: wordMap, nameIds, lookup: lookupMap, cache: new Map() };
}

/**
 * Resolves one token to its JMdict `ent_seq` word id, or `null` if it is not countable, not in JMdict,
 * or resolves to a name-only entry.
 */
export function attributeToken(
  token: Pick<SlimToken, 's' | 'd' | 'r' | 'p' | 'kind' | 'pt' | 'posLabel'>,
  lookup: WordAttributionLookup,
): number | null {
  if (lookup.words.size === 0) return null;
  if (!isCountableToken(token)) return null;

  const cacheKey = `${token.d}\0${token.s}\0${token.r || ''}\0${token.pt || ''}`;
  const cached = lookup.cache.get(cacheKey);
  if (cached !== undefined) return cached;

  const keys = lookupKeys(token.d);
  const candidateIds = new Set<number>();
  for (const key of keys) {
    const ids = lookup.lookup.get(key);
    if (!ids) continue;
    for (const id of ids) candidateIds.add(id);
  }

  if (candidateIds.size === 0) {
    lookup.cache.set(cacheKey, null);
    return null;
  }

  const query: IdentifyQuery = {
    lemma: token.d,
    surface: token.s,
    reading: token.r || undefined,
    pos: token.pt || undefined,
    locale: 'en',
  };

  let bestId: number | null = null;
  let bestScore = -Infinity;
  for (const id of candidateIds) {
    const word = lookup.words.get(id);
    if (!word) continue;
    const score = scoreWord(word, query);
    if (score > bestScore) {
      bestScore = score;
      bestId = id;
    }
  }

  const result = bestId !== null && !lookup.nameIds.has(bestId) ? bestId : null;
  lookup.cache.set(cacheKey, result);
  return result;
}

/**
 * Distinct sorted JMdict word ids of a segment's countable tokens, or `undefined` when the segment has no tokens,
 * no countable words, or the dictionary lookup is empty.
 */
export function extractSegmentWordIds(
  tokens: readonly SlimToken[] | null | undefined,
  lookup: WordAttributionLookup,
): number[] | undefined {
  if (!tokens?.length || lookup.words.size === 0) return undefined;

  const ids = new Set<number>();
  for (const token of tokens) {
    const id = attributeToken(token, lookup);
    if (id !== null) ids.add(id);
  }
  if (ids.size === 0) return undefined;
  return [...ids].sort((a, b) => a - b);
}

export interface SentenceComprehension {
  /** Number of distinct countable (non-ignored) words in the sentence that are not confirmed known. */
  unknownCount: number;
  /** Distinct unknown JMdict word ids (for underlining on the card). */
  unknownWordIds: number[];
  /** Distinct known JMdict word ids (excluding ignored). */
  knownCount: number;
  /** Total non-ignored countable words (`knownCount + unknownCount`). Always >= 1. */
  totalCount: number;
}

/**
 * Computes a sentence's i+N comprehension from its indexed `wordIds` and a reader's `known` / `ignored` sets.
 * Returns `null` ("not rated") when the sentence has no countable words or every countable word is ignored.
 */
export function computeComprehension(
  wordIds: readonly number[] | null | undefined,
  known: ReadonlySet<number>,
  ignored?: ReadonlySet<number>,
): SentenceComprehension | null {
  if (!wordIds?.length) return null;

  let knownCount = 0;
  const unknownWordIds: number[] = [];

  for (const id of wordIds) {
    if (ignored?.has(id)) continue;
    if (known.has(id)) knownCount++;
    else unknownWordIds.push(id);
  }

  const totalCount = knownCount + unknownWordIds.length;
  if (totalCount === 0) return null;

  return {
    unknownCount: unknownWordIds.length,
    unknownWordIds,
    knownCount,
    totalCount,
  };
}
