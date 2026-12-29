/**
 * The words of a sentence as the site's own parser cut it, for the search index and for the query that reads them.
 *
 * Elasticsearch cuts a sentence and a query separately, each with its own context, so one word can come out two ways:
 * お神酒 is one token in お神酒どう? and お + 神酒 when it is searched alone, and the search finds nothing. These
 * fields hold the parser's words instead, and a searched word is looked up in them whole, never cut again.
 */

import type { SlimToken } from '@app/models/Segment';
import { stemReading } from '@app/services/dictionary/identify';
import { hasKanji, lookupKeys } from '@app/services/dictionary/import/entries';
import { splitNegatedTerms } from './queryNegation';
import { attributeToken, writtenForms, type WordAttributionLookup } from './wordAttribution';

const normalize = (text: string): string => text.normalize('NFKC').trim();

/** What two spellings of one word share when only the okurigana or the honorific differs: お神酒 and 御神酒 are 神酒. */
const kanjiOf = (text: string): string => text.replace(/[^\p{Script=Han}々]|御/gu, '');

const isWord = (token: SlimToken): boolean => token.kind !== 'symbol';

/**
 * How one word can be searched: as written, its dictionary form, and the other spellings of its dictionary entry.
 *
 * A word in kana gets the entry's main kanji (びん → 瓶), if it is long enough to be told apart. A word in kanji gets its
 * reading, but only the one it has here (今日 read きょう is not こんにち), and the spellings with the same kanji. Another
 * kanji (見る, 観る) is a choice the writer made, so it is left to the index's own normalization.
 */
function formsOf(token: SlimToken, lookup: WordAttributionLookup): string[] {
  const lemma = normalize(token.inflection?.base || token.d);
  const forms = new Set([normalize(token.s), lemma]);
  const id = attributeToken(token, lookup);
  const word = id === null ? undefined : lookup.words.get(id);
  if (word) {
    const inKanji = hasKanji(lemma);
    const mainKanji = lemma.length > 1 ? writtenForms(word).find((form) => !form.kana && form.usual)?.text : undefined;
    const reading = inKanji && token.r ? stemReading(token.s, token.r) : null;
    for (const form of writtenForms(word)) {
      const fits = !inKanji
        ? form.kana || (mainKanji !== undefined && kanjiOf(form.text) === kanjiOf(mainKanji))
        : form.kana
          ? reading !== null && stemReading(lemma, form.text) === reading
          : kanjiOf(form.text) === kanjiOf(lemma);
      if (fits) forms.add(normalize(form.text));
    }
  }
  forms.delete('');
  return [...forms];
}

/** A set phrase joins words that still stand on their own: 意味がわからない, ありがとうございます. */
const isPhrase = (token: SlimToken): boolean => token.kind === 'expression' || token.p === '表現';

const MAX_JOINED_TOKENS = 4;
/** Shorter ones are mostly chance: と + も is not 友 (とも). */
const MIN_JOINED_LENGTH = 4;

/** The tokens from one on, joined as written one more at a time, while nothing separates them: どんな + に is どんなに. */
function joinedFrom(tokens: readonly SlimToken[], start: number): Array<{ word: string; b: number; e: number }> {
  const joined = [];
  const first = tokens[start];
  if (!first || !isWord(first) || isPhrase(first)) return [];
  let word = first.s;
  let end = first.e;
  for (const token of tokens.slice(start + 1, start + MAX_JOINED_TOKENS)) {
    if (!isWord(token) || isPhrase(token) || token.b !== end) break;
    word += token.s;
    end = token.e;
    if (word.length >= MIN_JOINED_LENGTH) joined.push({ word: normalize(word), b: first.b, e: end });
  }
  return joined;
}

const inDictionary = (word: string, lookup: WordAttributionLookup): boolean =>
  lookupKeys(word).some((key) => lookup.lookup.has(key));

/** The dictionary words the parser cut into several tokens. */
const joinedWords = (tokens: readonly SlimToken[], start: number, lookup: WordAttributionLookup): string[] =>
  joinedFrom(tokens, start)
    .map(({ word }) => word)
    .filter((word) => inDictionary(word, lookup));

/** One entry per token, in token order and empty for symbols, so a match can be traced to the token it starts at. */
export function extractWordForms(
  tokens: readonly SlimToken[] | null | undefined,
  lookup: WordAttributionLookup,
): string[][] | undefined {
  if (!tokens?.length) return undefined;
  return tokens.map((token, i) =>
    isWord(token) ? [...new Set([...formsOf(token, lookup), ...joinedWords(tokens, i, lookup)])] : [],
  );
}

/** A single word as written, and its dictionary form when only an ending follows it (ダメ in ダメな). */
function writtenWords(token: SlimToken): Array<{ word: string; b: number; e: number }> {
  if (!isWord(token) || isPhrase(token)) return [];
  const words = [{ word: normalize(token.s), b: token.b, e: token.e }];
  if (token.d && token.s !== token.d && token.s.startsWith(token.d)) {
    words.push({ word: normalize(token.d), b: token.b, e: token.b + token.d.length });
  }
  return words;
}

/** The distinct single words as written: what exact search finds. */
export function extractWordSurfaces(
  tokens: readonly SlimToken[] | null | undefined,
  lookup: WordAttributionLookup,
): string[] | undefined {
  if (!tokens?.length) return undefined;
  const words = tokens.flatMap((token, i) => [
    ...writtenWords(token).map(({ word }) => word),
    ...joinedWords(tokens, i, lookup),
  ]);
  return [...new Set(words)].filter(Boolean);
}

const COMPOUNDING = /[\p{Script=Han}\p{Script=Katakana}\p{N}々ー]/u;

/**
 * The dictionary words that are only a piece of a longer word here, which exact search leaves out. A piece in kana
 * always is (いかに in いかにも, びん in ふびん). One in kanji is when the word goes on in kanji, katakana or digits (交通
 * in 交通事故, 本 in 1本): kana around it is another word joined to it (人 in この人, 約束 in お約束).
 */
export function extractWordPieces(
  tokens: readonly SlimToken[] | null | undefined,
  lookup: WordAttributionLookup,
): string[] | undefined {
  const pieces = new Set<string>();
  for (const word of extractWordSurfaces(tokens, lookup) ?? []) {
    for (let start = 0; start < word.length; start++) {
      for (let end = start + 1; end <= word.length; end++) {
        const piece = word.slice(start, end);
        if (piece.length === word.length || pieces.has(piece)) continue;
        if (hasKanji(piece) && !COMPOUNDING.test(word.charAt(start - 1) + word.charAt(end))) continue;
        if (inDictionary(piece, lookup)) pieces.add(piece);
      }
    }
  }
  return pieces.size > 0 ? [...pieces] : undefined;
}

/** Anything the query parser reads as syntax: such a query says more than "these words". */
const QUERY_SYNTAX = /["()|&!*?+\\]|(?:^|\s)-|(?:^|\s)(?:AND|OR|NOT)(?:\s|$)/;
const JAPANESE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;

/** The space-separated words of a plain Japanese query; empty when it has search syntax or a word in another script. */
export function plainQueryWords(query: string): string[] {
  const text = normalize(query);
  if (QUERY_SYNTAX.test(text)) return [];
  const words = text.split(/\s+/).filter(Boolean);
  return words.every((word) => JAPANESE.test(word)) ? words : [];
}

/**
 * Splits `"交通" 事故` into what must match exactly and the rest. Null when nothing Japanese is quoted, or when other
 * syntax is mixed in and its meaning depends on the place of the quotes.
 */
export function splitQuotedJapanese(query: string): { exact: string[]; rest: string } | null {
  const exact: string[] = [];
  const rest = query
    .replace(/"([^"]+)"/g, (_, phrase: string) => {
      exact.push(phrase.trim());
      return ' ';
    })
    .trim();
  if (exact.length === 0 || !exact.every((phrase) => JAPANESE.test(phrase)) || QUERY_SYNTAX.test(rest)) return null;
  return { exact, rest };
}

/** Finds the searched words in a sentence, as character ranges. */
export type WordMatcher = (source: { tokens?: SlimToken[]; wordForms?: string[][] }) => Array<{ b: number; e: number }>;

/** Marks the words a search matched through these fields, which Elasticsearch cannot highlight in `textJa`. */
export function wordMatcher(search: string, exactMatch: boolean): WordMatcher | undefined {
  const { positive } = splitNegatedTerms(search, exactMatch);
  const split = exactMatch ? { exact: [positive], rest: '' } : splitQuotedJapanese(positive);
  const exact = new Set(
    (split?.exact ?? []).map(plainQueryWords).flatMap((words) => (words.length === 1 ? words : [])),
  );
  const words = new Set(plainQueryWords(split ? split.rest : positive));
  if (exact.size + words.size === 0) return undefined;

  return ({ tokens = [], wordForms }) =>
    tokens.flatMap((token, i) => {
      const written = exact.size > 0 ? writtenWords(token).filter(({ word }) => exact.has(word)) : [];
      const joined = joinedFrom(tokens, i).filter(({ word }) => exact.has(word) || words.has(word));
      if (written.length + joined.length > 0) return [...written, ...joined].map(({ b, e }) => ({ b, e }));
      if (!wordForms?.[i]?.some((form) => words.has(form))) return [];
      // The stem alone: the response marks the ending apart, as it does for Elasticsearch's own matches.
      return [{ b: token.b, e: (token.kind === 'inflected' && token.parts?.[0]?.e) || token.e }];
    });
}
