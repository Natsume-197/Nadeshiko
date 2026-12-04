import { toHiragana } from './wordEntry';

/**
 * The search box of the learn lists (task 57): kanji, vocabulary and grammar. One way to match, shared by the server
 * (vocabulary, kanji) and the page (grammar), so `たべる`, `タベル`, `taberu` and `食べる` find the same word and
 * `pequeno` finds "pequeño".
 */

/** How many matches a search answers with: enough to scan, few enough for one page. */
export const LEARN_SEARCH_LIMIT = 100;

/** Hepburn, Kunrei and the usual typing spellings, longest first when read. */
const ROMAJI: Record<string, string> = {
  a: 'あ',
  i: 'い',
  u: 'う',
  e: 'え',
  o: 'お',
  ka: 'か',
  ki: 'き',
  ku: 'く',
  ke: 'け',
  ko: 'こ',
  kya: 'きゃ',
  kyu: 'きゅ',
  kyo: 'きょ',
  ga: 'が',
  gi: 'ぎ',
  gu: 'ぐ',
  ge: 'げ',
  go: 'ご',
  gya: 'ぎゃ',
  gyu: 'ぎゅ',
  gyo: 'ぎょ',
  sa: 'さ',
  shi: 'し',
  si: 'し',
  su: 'す',
  se: 'せ',
  so: 'そ',
  sha: 'しゃ',
  shu: 'しゅ',
  she: 'しぇ',
  sho: 'しょ',
  sya: 'しゃ',
  syu: 'しゅ',
  syo: 'しょ',
  za: 'ざ',
  ji: 'じ',
  zi: 'じ',
  zu: 'ず',
  ze: 'ぜ',
  zo: 'ぞ',
  ja: 'じゃ',
  ju: 'じゅ',
  je: 'じぇ',
  jo: 'じょ',
  jya: 'じゃ',
  jyu: 'じゅ',
  jyo: 'じょ',
  zya: 'じゃ',
  zyu: 'じゅ',
  zyo: 'じょ',
  ta: 'た',
  chi: 'ち',
  ti: 'ち',
  tsu: 'つ',
  tu: 'つ',
  te: 'て',
  to: 'と',
  cha: 'ちゃ',
  chu: 'ちゅ',
  che: 'ちぇ',
  cho: 'ちょ',
  tya: 'ちゃ',
  tyu: 'ちゅ',
  tyo: 'ちょ',
  da: 'だ',
  di: 'ぢ',
  du: 'づ',
  de: 'で',
  do: 'ど',
  na: 'な',
  ni: 'に',
  nu: 'ぬ',
  ne: 'ね',
  no: 'の',
  nya: 'にゃ',
  nyu: 'にゅ',
  nyo: 'にょ',
  ha: 'は',
  hi: 'ひ',
  fu: 'ふ',
  hu: 'ふ',
  he: 'へ',
  ho: 'ほ',
  hya: 'ひゃ',
  hyu: 'ひゅ',
  hyo: 'ひょ',
  fa: 'ふぁ',
  fi: 'ふぃ',
  fe: 'ふぇ',
  fo: 'ふぉ',
  ba: 'ば',
  bi: 'び',
  bu: 'ぶ',
  be: 'べ',
  bo: 'ぼ',
  bya: 'びゃ',
  byu: 'びゅ',
  byo: 'びょ',
  pa: 'ぱ',
  pi: 'ぴ',
  pu: 'ぷ',
  pe: 'ぺ',
  po: 'ぽ',
  pya: 'ぴゃ',
  pyu: 'ぴゅ',
  pyo: 'ぴょ',
  ma: 'ま',
  mi: 'み',
  mu: 'む',
  me: 'め',
  mo: 'も',
  mya: 'みゃ',
  myu: 'みゅ',
  myo: 'みょ',
  ya: 'や',
  yu: 'ゆ',
  yo: 'よ',
  ra: 'ら',
  ri: 'り',
  ru: 'る',
  re: 'れ',
  ro: 'ろ',
  rya: 'りゃ',
  ryu: 'りゅ',
  ryo: 'りょ',
  wa: 'わ',
  wo: 'を',
  "n'": 'ん',
  va: 'ゔぁ',
  vi: 'ゔぃ',
  vu: 'ゔ',
  ve: 'ゔぇ',
  vo: 'ゔぉ',
};

/**
 * A query typed in romaji as hiragana (`taberu` → たべる, `gakkou` → がっこう, `konnichiha` → こんにちは), or null when
 * it is not romaji: other characters, or letters that spell no kana (`water`).
 */
export function romajiToKana(text: string): string | null {
  const input = text.toLowerCase().replace(/[\s-]/g, '');
  if (!/^[a-z']+$/.test(input)) return null;
  let out = '';
  let i = 0;
  while (i < input.length) {
    const char = input[i] as string;
    const next = input[i + 1];
    // A doubled consonant is a small tsu (gakkou, matcha), but nn is ん.
    if (next && char !== 'n' && /[bcdfghjkmprstvwyz]/.test(char) && (next === char || (char === 't' && next === 'c'))) {
      out += 'っ';
      i += 1;
      continue;
    }
    // nn is ん; before a vowel or y the second n starts the next kana (konnichiha, minna; but kin'en).
    if (char === 'n' && next === 'n') {
      out += 'ん';
      i += /[aiueoy]/.test(input[i + 2] ?? '') ? 1 : 2;
      continue;
    }
    const kana = [3, 2, 1].map((size) => ROMAJI[input.slice(i, i + size)]).find((found) => found !== undefined);
    const size = [3, 2, 1].find((n) => ROMAJI[input.slice(i, i + n)] !== undefined);
    if (kana !== undefined && size !== undefined) {
      out += kana;
      i += size;
    } else if (char === 'n') {
      // n before a consonant or at the end: ん (benkyou, hon).
      out += 'ん';
      i += 1;
    } else if (char === 'm' && next && /[bmp]/.test(next)) {
      // Hepburn writes ん as m before b, m and p (shimbun).
      out += 'ん';
      i += 1;
    } else {
      return null;
    }
  }
  return out;
}

/** Lower case, full-width folded, katakana as hiragana, accents and kun-reading dots dropped. */
export function normalizeLearnText(text: string): string {
  return toHiragana(text.normalize('NFKC').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').normalize('NFC'))
    .replace(/[.-]/g, '')
    .trim();
}

/** A query from the address: trimmed, at most 50 characters, or '' for none. */
export function learnQuery(value: unknown): string {
  return typeof value === 'string' ? value.trim().slice(0, 50) : '';
}

/**
 * How well an entry matches, lower is better, or null for no match. The entry's own spelling and reading count
 * before its meaning: exact, then starting with the query, then containing it; a meaning that is exactly the query
 * (one of its `;`/`,` parts) before one that only contains it.
 */
export function learnMatchScore(
  query: string,
  entry: { names: Array<string | null | undefined>; meanings: Array<string | null | undefined> },
): number | null {
  const q = normalizeLearnText(query);
  if (!q) return null;
  const names = entry.names.filter((name): name is string => !!name).map(normalizeLearnText);
  // Romaji also looks for the kana it spells: `taberu` finds 食べる by its reading.
  const kana = romajiToKana(q);
  const forms = kana ? [q, kana] : [q];
  if (names.some((name) => forms.includes(name))) return 0;
  if (names.some((name) => forms.some((form) => name.startsWith(form)))) return 1;
  if (names.some((name) => forms.some((form) => name.includes(form)))) return 2;
  const meanings = entry.meanings.filter((meaning): meaning is string => !!meaning).map(normalizeLearnText);
  const parts = meanings.flatMap((meaning) => meaning.split(/[;,]/).map((part) => part.replace(/\(.*?\)/g, '').trim()));
  if (parts.some((part) => part === q || part === `to ${q}`)) return 3;
  if (meanings.some((meaning) => meaning.includes(q))) return 4;
  return null;
}

/** The entries that match, best first, keeping the list's own order among equals; at most `limit`. */
export function learnSearch<T>(
  query: string,
  list: readonly T[],
  fields: (item: T) => { names: Array<string | null | undefined>; meanings: Array<string | null | undefined> },
  limit = LEARN_SEARCH_LIMIT,
): T[] {
  return list
    .map((item, index) => ({ item, index, score: learnMatchScore(query, fields(item)) }))
    .filter((match): match is { item: T; index: number; score: number } => match.score !== null)
    .sort((a, b) => a.score - b.score || a.index - b.index)
    .slice(0, limit)
    .map((match) => match.item);
}
