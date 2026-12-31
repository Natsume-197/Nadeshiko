/**
 * Single counting policy for Smart Search / "Sentences at your level" (task 56), shared by the Elasticsearch indexer
 * (`SegmentIndexer`) and the per-result i+N badge evaluator so both never disagree on the same sentence.
 *
 * Pure module: the caller loads a compact `WordAttributionLookup` (full snapshot for bulk indexing/imports, or a
 * tiny per-page slice for live Smart Search) and passes it in.
 */

import type { SlimToken } from '@app/models/Segment';
import { stemReading, type IdentifyQuery, type StoredWord } from '@app/services/dictionary/identify';
import { hasKanji, lookupKeys, toHiragana } from '@app/services/dictionary/import/entries';
import { NAME_TYPES, POS_FAMILIES, POS_FAMILY_ORDER, RARE, SEARCH_ONLY } from '@app/services/dictionary/jmdictTags';
import { isContentToken } from './difficulty';

export type AttributableToken = Pick<SlimToken, 's' | 'd' | 'r' | 'p' | 'kind' | 'pt' | 'posLabel' | 'w'>;

// Bit layout for `AttributionWord.flags`:
//   bits 0..12: POS_FAMILY_ORDER match mask (verb is bit 0)
//   bit 13:     usuallyKana (first English sense misc includes 'uk')
//   bit 14:     isName (source === 'jmnedict' or every English sense has a NAME_TYPES misc tag)
//   bit 15:     hasKanjiForms (at least one form has kana === false)
function assertPosFamilyBitWidth(count: number): void {
  if (count !== 13) {
    throw new Error(`POS_FAMILY_ORDER has ${count} entries; bits 0..12 are the POS mask and bit 13 is usuallyKana`);
  }
}
assertPosFamilyBitWidth(POS_FAMILY_ORDER.length);
const POS_FAMILY_CHECKS = POS_FAMILY_ORDER.map((key, index) => [key, 1 << index, POS_FAMILIES[key]] as const);

const POS_FAMILY_BIT: Readonly<Record<string, number>> = Object.fromEntries(
  POS_FAMILY_CHECKS.map(([key, bit]) => [key, bit]),
);

const WORD_FLAG_USUALLY_KANA = 1 << 13;
const WORD_FLAG_IS_NAME = 1 << 14;
const WORD_FLAG_HAS_KANJI_FORMS = 1 << 15;

// Bit layout for `AttributionWord.formFlags` (1 byte per form):
const FORM_FLAG_KANA = 1 << 0;
const FORM_FLAG_COMMON = 1 << 1;
const FORM_FLAG_ACTIVE = 1 << 2;
const FORM_FLAG_SEARCH_ONLY = 1 << 3;
const FORM_FLAG_RARE = 1 << 4;

/** Maximum entries kept in a lookup's per-snapshot token cache (prevents unbounded growth over long runs). */
export const MAX_LOOKUP_CACHE_SIZE = 50_000;

/**
 * Compact per-word representation containing only the signals `scoreWord` and Anki matching read.
 * Drops `StoredSense` objects, empty metadata arrays, `applies_to_kanji`, and raw tag arrays (~85% less V8 heap).
 */
export interface AttributionWord {
  readonly id: number;
  /** Precomputed static score contribution: common + jlpt + corpus frequency + isName + active. */
  readonly baseScore: number;
  /** Corpus frequency per million (0 when unmeasured); used by Anki dominance tie-breaking. */
  readonly perMillion: number;
  /** Packed POS family bitmask (bits 0..12) + usuallyKana/isName/hasKanjiForms flags (bits 13..15). */
  readonly flags: number;
  readonly formTexts: readonly string[];
  readonly formFlags: Uint8Array;
}

export interface WordAttributionLookup {
  readonly words: ReadonlyMap<number, AttributionWord>;
  readonly nameIds: ReadonlySet<number>;
  /** Key -> single word_id or array of word_ids (avoids allocating a 1-element array for single-hit keys). */
  readonly lookup: ReadonlyMap<string, number | readonly number[]>;
  /** Bounded token-tuple cache for the lifetime of this lookup snapshot. */
  readonly cache: Map<string, number | null>;
}

export const EMPTY_WORD_ATTRIBUTION_LOOKUP: WordAttributionLookup = {
  words: new Map(),
  nameIds: new Set(),
  lookup: new Map(),
  cache: new Map(),
};

export interface CompactWordRow {
  id: number;
  common: boolean;
  jlpt: number | null;
  per_million: number | null;
}

export interface CompactFormRow {
  word_id: number;
  text: string;
  kana: boolean;
  common: boolean;
  tags: string[];
  active: boolean;
}

export interface CompactSenseRow {
  word_id: number;
  pos: string[];
  misc: string[];
}

export interface LookupRow {
  key: string;
  word_id: number;
}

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
export function isCountableToken(token: AttributableToken): boolean {
  if (!isContentToken(token)) return false;
  if (SINGLE_HIRAGANA.test(token.d) && SINGLE_HIRAGANA.test(token.s)) return false;
  if (token.pt && SKIP_PT.has(token.pt)) return false;
  if (token.posLabel && SKIP_POS_LABEL.has(token.posLabel)) return false;
  if (SKIP_RAW_POS.has(token.p)) return false;
  return true;
}

/** Stable cache key for a token attribution tuple. */
export function tokenAttributionCacheKey(token: Pick<SlimToken, 's' | 'd' | 'r' | 'pt' | 'w'>): string {
  return `${token.d}\0${token.s}\0${token.r || ''}\0${token.pt || ''}\0${token.w ?? ''}`;
}

function packFormFlags(form: { kana: boolean; common: boolean; active: boolean; tags: readonly string[] }): number {
  let bits = 0;
  if (form.kana) bits |= FORM_FLAG_KANA;
  if (form.common) bits |= FORM_FLAG_COMMON;
  if (form.active) bits |= FORM_FLAG_ACTIVE;
  for (const tag of form.tags) {
    if (SEARCH_ONLY.has(tag)) bits |= FORM_FLAG_SEARCH_ONLY;
    if (RARE.has(tag)) bits |= FORM_FLAG_RARE;
  }
  return bits;
}

function computePosMask(posCodes: readonly string[]): number {
  let mask = 0;
  for (const code of posCodes) {
    for (const [, bit, check] of POS_FAMILY_CHECKS) {
      if ((mask & bit) === 0 && check(code)) {
        mask |= bit;
      }
    }
  }
  return mask;
}

function senseHasNameType(misc: readonly string[]): boolean {
  for (const tag of misc) {
    if (NAME_TYPES.has(tag)) return true;
  }
  return false;
}

function computeBaseScore(
  common: boolean,
  jlpt: number | null,
  perMillion: number | null,
  wordIsName: boolean,
  active: boolean,
): number {
  let score = 0;
  if (common) score += 20;
  if (jlpt !== null) score += 5;
  if (perMillion !== null) score += Math.min(20, 5 * Math.log10(1 + perMillion));
  if (wordIsName) score -= 50;
  if (!active) score -= 30;
  return score;
}

/** The active spellings of a word. `usual` is false for a rare, outdated or search-only one. */
export function writtenForms(word: AttributionWord): Array<{ text: string; kana: boolean; usual: boolean }> {
  return word.formTexts.flatMap((text, i) => {
    const flags = word.formFlags[i] ?? 0;
    if ((flags & FORM_FLAG_ACTIVE) === 0) return [];
    return [
      {
        text,
        kana: (flags & FORM_FLAG_KANA) !== 0,
        usual: (flags & (FORM_FLAG_SEARCH_ONLY | FORM_FLAG_RARE)) === 0,
      },
    ];
  });
}

/** Converts a `StoredWord` into its compact `AttributionWord` equivalent (identical scoring to `identify.scoreWord`). */
export function toAttributionWord(word: StoredWord): AttributionWord {
  const formTexts: string[] = [];
  const formFlags = new Uint8Array(word.forms.length);
  let flags = 0;

  for (let i = 0; i < word.forms.length; i++) {
    const f = word.forms[i];
    if (!f) continue;
    formTexts.push(f.text);
    formFlags[i] = packFormFlags(f);
    if (!f.kana) flags |= WORD_FLAG_HAS_KANJI_FORMS;
  }

  let allSensesName = word.senses.length > 0;
  for (let i = 0; i < word.senses.length; i++) {
    const s = word.senses[i];
    if (!s) continue;
    if (i === 0 && s.misc.includes('uk')) flags |= WORD_FLAG_USUALLY_KANA;
    if (allSensesName && !senseHasNameType(s.misc)) allSensesName = false;
    flags |= computePosMask(s.pos);
  }

  const wordIsName = word.source === 'jmnedict' || allSensesName;
  if (wordIsName) flags |= WORD_FLAG_IS_NAME;

  const perMillion = word.frequency ? word.frequency.perMillion : null;
  const baseScore = computeBaseScore(word.common, word.jlpt, perMillion, wordIsName, word.active);

  return {
    id: word.id,
    baseScore,
    perMillion: perMillion ?? 0,
    flags,
    formTexts,
    formFlags,
  };
}

function addLookupRow(lookupMap: Map<string, number | number[]>, key: string, wordId: number): void {
  const existing = lookupMap.get(key);
  if (existing === undefined) {
    lookupMap.set(key, wordId);
  } else if (typeof existing === 'number') {
    lookupMap.set(key, [existing, wordId]);
  } else {
    existing.push(wordId);
  }
}

/** Builds a compact in-memory attribution lookup from `StoredWord`s and `dict.lookup` rows. */
export function buildWordAttributionLookup(
  words: Iterable<StoredWord>,
  lookupRows: Iterable<LookupRow>,
): WordAttributionLookup {
  const wordMap = new Map<number, AttributionWord>();
  const nameIds = new Set<number>();

  for (const w of words) {
    if (w.source !== 'jmdict' || !w.active) continue;
    const compact = toAttributionWord(w);
    wordMap.set(w.id, compact);
    if ((compact.flags & WORD_FLAG_IS_NAME) !== 0) nameIds.add(w.id);
  }

  const lookupMap = new Map<string, number | number[]>();
  for (const row of lookupRows) {
    if (!wordMap.has(row.word_id)) continue;
    addLookupRow(lookupMap, row.key, row.word_id);
  }

  return { words: wordMap, nameIds, lookup: lookupMap, cache: new Map() };
}

/** A lookup under construction: `addCompactRows` fills it, one slice of words at a time. */
export interface MutableWordAttributionLookup extends WordAttributionLookup {
  readonly words: Map<number, AttributionWord>;
  readonly nameIds: Set<number>;
  readonly lookup: Map<string, number | number[]>;
}

export function createWordAttributionLookup(): MutableWordAttributionLookup {
  return { words: new Map(), nameIds: new Set(), lookup: new Map(), cache: new Map() };
}

/**
 * Adds a slice of words to `target` directly from SQL rows, without materializing intermediate
 * `StoredWord`/`StoredForm`/`StoredSense` objects. The slice holds every row of its words. Assumes `formsRes` and
 * `sensesRes` are ordered by `(word_id, idx)` and pre-filtered to active JMdict words.
 */
export function addCompactRows(
  target: MutableWordAttributionLookup,
  wordsRes: readonly CompactWordRow[],
  formsRes: readonly CompactFormRow[],
  sensesRes: readonly CompactSenseRow[],
  lookupRes: readonly LookupRow[],
): void {
  const formTextsByWord = new Map<number, string[]>();
  const formFlagsByWord = new Map<number, number[]>();
  const hasKanjiSet = new Set<number>();

  for (const f of formsRes) {
    let texts = formTextsByWord.get(f.word_id);
    let fFlags = formFlagsByWord.get(f.word_id);
    if (!texts || !fFlags) {
      texts = [];
      fFlags = [];
      formTextsByWord.set(f.word_id, texts);
      formFlagsByWord.set(f.word_id, fFlags);
    }
    texts.push(f.text);
    fFlags.push(packFormFlags(f));
    if (!f.kana) hasKanjiSet.add(f.word_id);
  }

  // Collapse senses directly into per-word bitmasks (zero StoredSense objects).
  const senseFlagsByWord = new Map<number, number>();
  const nameCandidateByWord = new Map<number, boolean>();

  for (const s of sensesRes) {
    const prevFlags = senseFlagsByWord.get(s.word_id);
    let flags = (prevFlags ?? 0) | computePosMask(s.pos);
    if (prevFlags === undefined && s.misc.includes('uk')) {
      flags |= WORD_FLAG_USUALLY_KANA;
    }
    senseFlagsByWord.set(s.word_id, flags);

    const prevName = nameCandidateByWord.get(s.word_id);
    if (prevName === undefined) {
      nameCandidateByWord.set(s.word_id, senseHasNameType(s.misc));
    } else if (prevName && !senseHasNameType(s.misc)) {
      nameCandidateByWord.set(s.word_id, false);
    }
  }

  for (const r of wordsRes) {
    let flags = senseFlagsByWord.get(r.id) ?? 0;
    if (hasKanjiSet.has(r.id)) flags |= WORD_FLAG_HAS_KANJI_FORMS;
    const wordIsName = nameCandidateByWord.get(r.id) === true;
    if (wordIsName) {
      flags |= WORD_FLAG_IS_NAME;
      target.nameIds.add(r.id);
    }

    const texts = formTextsByWord.get(r.id) ?? [];
    const rawFlags = formFlagsByWord.get(r.id);
    const formFlags = rawFlags ? Uint8Array.from(rawFlags) : new Uint8Array(0);
    const perMillion = r.per_million === null ? null : Number(r.per_million);

    target.words.set(r.id, {
      id: r.id,
      baseScore: computeBaseScore(r.common, r.jlpt, perMillion, wordIsName, true),
      perMillion: perMillion ?? 0,
      flags,
      formTexts: texts,
      formFlags,
    });
  }

  for (const row of lookupRes) {
    if (!target.words.has(row.word_id)) continue;
    addLookupRow(target.lookup, row.key, row.word_id);
  }
}

/** Builds a compact `WordAttributionLookup` from the rows of a small set of words (see {@link addCompactRows}). */
export function buildCompactWordAttributionLookup(
  wordsRes: readonly CompactWordRow[],
  formsRes: readonly CompactFormRow[],
  sensesRes: readonly CompactSenseRow[],
  lookupRes: readonly LookupRow[],
): WordAttributionLookup {
  if (wordsRes.length === 0) return EMPTY_WORD_ATTRIBUTION_LOOKUP;
  const lookup = createWordAttributionLookup();
  addCompactRows(lookup, wordsRes, formsRes, sensesRes, lookupRes);
  return lookup;
}

/** Scores a compact `AttributionWord` identically to `scoreWord(storedWord, query)` in `identify.ts`. */
export function scoreAttributionWord(word: AttributionWord, query: IdentifyQuery): number {
  const keys = new Set(lookupKeys(query.lemma));
  const formTexts = word.formTexts;
  const formFlags = word.formFlags;

  let matchedCount = 0;
  let matchedExact = false;
  let allMatchedKana = true;
  let anyMatchedCommon = false;
  let allMatchedInactive = true;
  let allMatchedSearchOnly = true;
  let allMatchedRare = true;

  for (let i = 0; i < formTexts.length; i++) {
    const text = formTexts[i];
    if (text === undefined) continue;
    if (!keys.has(text) && !keys.has(toHiragana(text))) continue;
    const ff = formFlags[i] ?? 0;
    matchedCount++;
    if (text === query.lemma) matchedExact = true;
    if ((ff & FORM_FLAG_KANA) === 0) allMatchedKana = false;
    if ((ff & FORM_FLAG_COMMON) !== 0) anyMatchedCommon = true;
    if ((ff & FORM_FLAG_ACTIVE) !== 0) allMatchedInactive = false;
    if ((ff & FORM_FLAG_SEARCH_ONLY) === 0) allMatchedSearchOnly = false;
    if ((ff & FORM_FLAG_RARE) === 0) allMatchedRare = false;
  }

  let score = matchedExact ? 100 : 60;

  if ((word.flags & WORD_FLAG_HAS_KANJI_FORMS) !== 0 && matchedCount > 0 && allMatchedKana) {
    score += (word.flags & WORD_FLAG_USUALLY_KANA) !== 0 || anyMatchedCommon ? 15 : -15;
  }

  if (matchedCount > 0 && allMatchedInactive) score -= 30;
  if (matchedCount > 0 && allMatchedSearchOnly) score -= 20;
  else if (matchedCount > 0 && allMatchedRare) score -= 10;

  if (query.reading && hasKanji(query.lemma)) {
    const wanted = stemReading(query.surface || query.lemma, query.reading);
    let fits = false;
    for (let i = 0; i < formTexts.length; i++) {
      const text = formTexts[i];
      const ff = formFlags[i] ?? 0;
      if (text !== undefined && (ff & FORM_FLAG_KANA) !== 0 && stemReading(query.lemma, text) === wanted) {
        fits = true;
        break;
      }
    }
    score += fits ? 50 : -40;
  }

  const posBit = query.pos ? POS_FAMILY_BIT[query.pos] : undefined;
  if (posBit !== undefined) {
    score += (word.flags & posBit) !== 0 ? 30 : -30;
  }

  return score + word.baseScore;
}

/** Iterates candidate `word_id`s for a lookup key (supports compact single-number or array entries). */
export function addCandidatesForKey(
  lookup: WordAttributionLookup,
  key: string,
  target: Set<number>,
  excludeNames: boolean = false,
): void {
  const entry = lookup.lookup.get(key);
  if (entry === undefined) return;
  if (typeof entry === 'number') {
    if (!excludeNames || !lookup.nameIds.has(entry)) target.add(entry);
    return;
  }
  for (const id of entry) {
    if (!excludeNames || !lookup.nameIds.has(id)) target.add(id);
  }
}

function setBoundedCache(cache: Map<string, number | null>, key: string, value: number | null): void {
  if (cache.size >= MAX_LOOKUP_CACHE_SIZE && !cache.has(key)) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, value);
}

/**
 * Resolves one token to its JMdict `ent_seq` word id, or `null` if it is not countable, not in JMdict,
 * or resolves to a name-only entry.
 */
export function attributeToken(token: AttributableToken, lookup: WordAttributionLookup): number | null {
  if (lookup.words.size === 0) return null;
  if (!isCountableToken(token)) return null;
  if (token.w !== undefined) return token.w || null;

  const cacheKey = tokenAttributionCacheKey(token);
  const cached = lookup.cache.get(cacheKey);
  if (cached !== undefined) return cached;

  const keys = lookupKeys(token.d);
  const candidateIds = new Set<number>();
  for (const key of keys) {
    addCandidatesForKey(lookup, key, candidateIds);
  }

  if (candidateIds.size === 0) {
    setBoundedCache(lookup.cache, cacheKey, null);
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
    const score = scoreAttributionWord(word, query);
    if (score > bestScore) {
      bestScore = score;
      bestId = id;
    }
  }

  const result = bestId !== null && !lookup.nameIds.has(bestId) ? bestId : null;
  setBoundedCache(lookup.cache, cacheKey, result);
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
