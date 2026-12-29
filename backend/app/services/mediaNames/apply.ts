/**
 * Puts a title's names (`MediaName`) into its sentences. The parser reads a sentence without knowing the title, so it
 * reads 月 as つき in every one and cuts 照橋, a name in no dictionary, into 照 and 橋.
 */

import type { SlimToken } from '@app/models/Segment';
import { hasHanScript, toHiragana, toKatakana } from '@app/services/parser/combine/kana';
import { surfaceFurigana } from '@app/services/parser/furigana';
import { capitalizedWords, namesInBoth, readingKey } from './spelling';

export interface TitleName {
  surface: string;
  /** Hiragana. */
  reading: string;
  /** Set by hand: it replaces even a reading that only spells a long vowel another way. */
  manual?: boolean;
  /** What the spelling means as an ordinary word (光 is `light`). Empty when it is nothing but a name. */
  meanings?: readonly string[];
  /** How the translations write the name (`spelling.ts`); needed to tell it from the ordinary word. */
  key?: string;
  /** Other readings the translations use for the same spelling: 和 is なごみ, but 和くん is かず, for Kazuya. */
  also?: readonly string[];
}

export interface SentenceTranslations {
  english: string;
  spanish: string;
}

export type TitleNames = ReadonlyMap<string, TitleName>;

/** The most tokens one name is found cut into: 四|十|九院. */
export const MAX_NAME_TOKENS = 3;

const isKanjiOnly = (text: string): boolean => /^[\p{Script=Han}々]+$/u.test(text);

const ENDS_IN_NUMBER = /[0-9０-９一二三四五六七八九十百千何数]$/u;

/** A word of the sentence that a name may stand for. An inflected or counted one is not a name: 月 in 3|月. */
export function canBeName(token: SlimToken, previous?: SlimToken): boolean {
  if (token.kind === 'symbol' || token.kind === 'inflected' || token.kind === 'counter') return false;
  if (token.posLabel === 'Counter' || token.posLabel === 'Numeric') return false;
  if (previous?.e === token.b && ENDS_IN_NUMBER.test(previous.s)) return false;
  return hasHanScript(token.s);
}

/** The tokens from one on, joined one more at a time while they are all kanji and nothing separates them. */
export function* kanjiRuns(
  tokens: readonly SlimToken[],
  start: number,
): Generator<{ surface: string; length: number }, void, undefined> {
  const first = tokens[start];
  if (!first || !hasHanScript(first.s)) return;
  yield { surface: first.s, length: 1 };
  if (!isKanjiOnly(first.s)) return;
  let surface = first.s;
  let end = first.e;
  for (let length = 2; length <= MAX_NAME_TOKENS; length++) {
    const next = tokens[start + length - 1];
    if (!next || next.b !== end || !isKanjiOnly(next.s)) return;
    surface += next.s;
    end = next.e;
    yield { surface, length };
  }
}

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Whether the English says the ordinary word: `light` or `lights` for 光. */
export function saysMeaning(english: string, meanings: readonly string[]): boolean {
  if (meanings.length === 0) return false;
  return new RegExp(`\\b(?:${meanings.map(escaped).join('|')})s?\\b`, 'i').test(english);
}

/** Whether this sentence uses the spelling as the ordinary word: its translation says so and does not say the name. */
function isOrdinaryHere(name: TitleName, translations: SentenceTranslations): boolean {
  if (name.manual || !name.meanings?.length || !saysMeaning(translations.english, name.meanings)) return false;
  return !namesInBoth(translations.english, translations.spanish).has(name.key ?? readingKey(name.reading));
}

/** How the name is read in this sentence: another way only if a translation writes that and none the usual one. */
function readingHere(name: TitleName, { english, spanish }: SentenceTranslations): string {
  if (name.manual || !name.also?.length) return toHiragana(name.reading);
  const said = new Set([...capitalizedWords(english), ...capitalizedWords(spanish)]);
  const usual = said.has(name.key ?? readingKey(name.reading));
  return toHiragana((usual ? undefined : name.also.find((other) => said.has(readingKey(other)))) ?? name.reading);
}

function nameToken(name: TitleName, reading: string, tokens: readonly SlimToken[]): SlimToken {
  const first = tokens[0] as SlimToken;
  const last = tokens.at(-1) as SlimToken;
  const furigana = surfaceFurigana(name.surface, { reading });
  const parts = tokens.length > 1 ? tokens.map(({ s, b, e }) => ({ s, b, e })) : first.parts;
  return {
    s: name.surface,
    d: name.surface,
    r: toKatakana(reading),
    b: first.b,
    e: last.e,
    p: '名詞',
    kind: 'word',
    posLabel: 'Proper noun',
    pt: 'noun',
    ...(parts ? { parts } : {}),
    ...(furigana ? { f: furigana } : {}),
    raw: [...tokens],
  };
}

/** The two words of a name the parser took for a verb with its honorific: 海砂さん as 海砂する in the negative. */
function nameAndHonorific(
  token: SlimToken,
  names: TitleNames,
  translations: SentenceTranslations,
): SlimToken[] | undefined {
  if (token.kind !== 'inflected') return undefined;
  const honorific = /(?:さん|くん|ちゃん)$/.exec(token.s)?.[0];
  const name = honorific && names.get(token.s.slice(0, -honorific.length));
  if (!honorific || !name) return undefined;
  const { parts: _parts, ...read } = nameToken(name, readingHere(name, translations), [token]);
  const end = token.b + name.surface.length;
  return [
    { ...read, e: end },
    {
      s: honorific,
      d: honorific,
      r: toKatakana(honorific),
      b: end,
      e: token.e,
      p: '接尾辞',
      kind: 'word',
      posLabel: 'Suffix',
      pt: 'suf',
      // Undone with the name, which has the parser's token.
      raw: [],
    },
  ];
}

/** The parser's own tokens, as they were before `applyNames`. */
export function undoNames(tokens: readonly SlimToken[]): SlimToken[] {
  return tokens.flatMap((token) => token.raw ?? [token]);
}

/** What a sentence shows its readers and the index: the same tokens without what only this module reads. */
export function withoutRaw(tokens: readonly SlimToken[]): SlimToken[] {
  return tokens.map((token) => {
    if (!token.raw) return token;
    const { raw: _raw, ...rest } = token;
    return rest;
  });
}

/**
 * The sentence with the title's names read, and joined, as they are in it. Running it again on its own result gives
 * the same tokens, with an old list or a new one: it always starts from what the parser said.
 */
export function applyNames(
  tokens: readonly SlimToken[],
  names: TitleNames | undefined,
  translations: SentenceTranslations,
): SlimToken[] {
  const parsed = undoNames(tokens);
  if (!names?.size) return parsed;
  const out: SlimToken[] = [];
  for (let i = 0; i < parsed.length; ) {
    let found: { name: TitleName; length: number } | undefined;
    for (const { surface, length } of kanjiRuns(parsed, i)) {
      const name = names.get(surface);
      if (name) found = { name, length };
    }
    const token = parsed[i] as SlimToken;
    const called = nameAndHonorific(token, names, translations);
    if (called) {
      out.push(...called);
      i += 1;
      continue;
    }
    const reading = found && readingHere(found.name, translations);
    const cut = parsed.slice(i, i + (found?.length ?? 1));
    if (!found || !reading || !changes(found.name, reading, cut, parsed[i - 1], translations)) {
      out.push(token);
      i += 1;
      continue;
    }
    out.push(nameToken(found.name, reading, cut));
    i += found.length;
  }
  return out;
}

function changes(
  name: TitleName,
  reading: string,
  tokens: readonly SlimToken[],
  previous: SlimToken | undefined,
  translations: SentenceTranslations,
): boolean {
  if (tokens.length === 1) {
    const [token] = tokens as [SlimToken];
    if (!canBeName(token, previous)) return false;
    // ゆうき and ゆき are both Yuki: the parser's own choice stays, unless somebody corrected it.
    const same = name.manual ? toHiragana(token.r) === reading : readingKey(token.r) === readingKey(reading);
    if (same) return false;
  }
  return !isOrdinaryHere(name, translations);
}
