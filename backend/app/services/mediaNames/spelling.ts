/**
 * Names as a translation writes them. Readings and translations are compared by one key, because a subtitle spells
 * the same name many ways: Yuuko, Yūko, Yuhko and Yuko are all ゆうこ or ゆこ.
 */

import { toHiragana } from '@app/services/parser/combine/kana';

const ROMAJI = new Map<string, string>();
for (const [consonant, row] of [
  ['', 'あいうえお'],
  ['k', 'かきくけこ'],
  ['s', 'さしすせそ'],
  ['t', 'たちつてと'],
  ['n', 'なにぬねの'],
  ['h', 'はひふへほ'],
  ['m', 'まみむめも'],
  ['r', 'らりるれろ'],
  ['g', 'がぎぐげご'],
  ['z', 'ざじずぜぞ'],
  ['d', 'だぢづでど'],
  ['b', 'ばびぶべぼ'],
  ['p', 'ぱぴぷぺぽ'],
] as const) {
  for (const [i, kana] of [...row].entries()) ROMAJI.set(kana, consonant + 'aiueo'.charAt(i));
}
for (const [kana, romaji] of [
  ['し', 'shi'],
  ['ち', 'chi'],
  ['つ', 'tsu'],
  ['ふ', 'fu'],
  ['じ', 'ji'],
  ['ぢ', 'ji'],
  ['づ', 'zu'],
  ['や', 'ya'],
  ['ゆ', 'yu'],
  ['よ', 'yo'],
  ['わ', 'wa'],
  ['を', 'o'],
  ['ん', 'n'],
  ['ゔ', 'vu'],
] as const) {
  ROMAJI.set(kana, romaji);
}
const GLIDES: Readonly<Record<string, string>> = { ゃ: 'a', ゅ: 'u', ょ: 'o' };

/** Hepburn romaji of a reading, long vowels written out (おう is `ou`). */
export function romanize(reading: string): string {
  const kana = toHiragana(reading);
  let out = '';
  for (let i = 0; i < kana.length; i++) {
    const char = kana.charAt(i);
    const glide = GLIDES[char];
    if (char === 'っ') {
      const rest = romanize(kana.slice(i + 1));
      return out + (rest.startsWith('ch') ? 't' : rest.slice(0, 1)) + rest;
    }
    if (glide && out) {
      const stem = out.slice(0, -1);
      out = stem + (/(?:sh|ch|j)$/.test(stem) ? '' : 'y') + glide;
    } else if (char === 'ー') out += out.slice(-1);
    else out += ROMAJI.get(char) ?? char;
  }
  return out;
}

/** What every spelling of one name shares: `Yuuko`, `Yuhko` and `Yuko` are `yuko`. */
export function nameKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z]/g, '')
    .replace(/oh(?![aiueo])/g, 'o')
    .replace(/o[ou]+/g, 'o')
    .replace(/uu+/g, 'u')
    .replace(/aa+/g, 'a')
    .replace(/ii+/g, 'i')
    .replace(/ee+/g, 'e');
}

export const readingKey = (reading: string): string => nameKey(romanize(reading));

/** The key of a name the translators wrote as the English word it sounds like: 月 (ライト) is `Light`. */
export const wordKey = (word: string): string => `=${word.toLowerCase()}`;
export const isWordKey = (key: string): boolean => key.startsWith('=');

export const withoutAccents = (text: string): string => text.normalize('NFD').replace(/\p{Mn}/gu, '');

const SENTENCE_BREAK = /[.!?¿¡:\n"“”…—-]+\s*/;
const WORD = /[A-Za-z]+(?:'s)?/g;

/**
 * The keys of the capitalised words of a translation, which is where its names are. A word that does not open a
 * sentence is there also as written (`wordKey`): any word opens a sentence with a capital, so only then does `Light`
 * say it is a name.
 */
export function capitalizedWords(text: string): Set<string> {
  const keys = new Set<string>();
  for (const sentence of withoutAccents(text).split(SENTENCE_BREAK)) {
    let first = true;
    for (const [match] of sentence.matchAll(WORD)) {
      const word = match.endsWith("'s") ? match.slice(0, -2) : match;
      if (word.length > 1 && word.charAt(0) >= 'A' && word.charAt(0) <= 'Z') {
        keys.add(nameKey(word));
        if (!first) keys.add(wordKey(word));
      }
      first = false;
    }
  }
  keys.delete('');
  return keys;
}

/** The names a sentence's translations agree on. Written alike in both is what tells a name (Yuki) from a word (Moon,
 * Luna). */
export function namesInBoth(english: string, spanish: string): Set<string> {
  const other = capitalizedWords(spanish);
  const both = new Set<string>();
  if (other.size === 0) return both;
  for (const key of capitalizedWords(english)) if (other.has(key)) both.add(key);
  return both;
}
