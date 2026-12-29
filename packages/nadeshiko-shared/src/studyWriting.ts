import { toHiragana } from './kana';

interface WritingToken {
  s: string;
  d: string;
  r: string;
  b: number;
  e: number;
  posLabel?: string | null;
}

const SINGLE_KANJI = /^\p{Unified_Ideograph}$/u;
const KANJI_CHAR = /\p{Unified_Ideograph}/u;
const NAME_PREFIX = /(?:Mr|Ms|Mrs|Dr|Prof)\.?\s*$/i;
const NAME_SUFFIX = /^(?:さん|くん|君|ちゃん|様|さま|氏|殿)/u;

/** True when a single-kanji token sits inside a split kanji compound or person name (e.g. Mr.模木, 月くん). */
function isGluedSingleKanji(content: string, start: number, end: number): boolean {
  const before = start > 0 ? content[start - 1] : '';
  const after = end < content.length ? content[end] : '';
  if ((before && KANJI_CHAR.test(before)) || (after && KANJI_CHAR.test(after))) return true;
  if (NAME_PREFIX.test(content.slice(Math.max(0, start - 8), start))) return true;
  if (NAME_SUFFIX.test(content.slice(end, end + 4))) return true;
  return false;
}

/** Only hide spans attributed to this exact word. Repeated answers, conjugations and
 * irregular readings must produce the same prompt on the server and offline. */
export function writingCue(
  word: string,
  reading: string,
  content: string,
  tokens: readonly WritingToken[],
  wordTokens: readonly number[],
) {
  const glyphs = (text: string) => text.match(/\p{Unified_Ideograph}/gu)?.join('');
  const expected = glyphs(word);
  if (!expected || !reading) return null;
  const bareKanji = SINGLE_KANJI.test(word);
  const chunks: string[] = [];
  let answer = '';
  let cue = '';
  let end = 0;
  for (const i of wordTokens) {
    const token = tokens[i];
    if (!token || token.posLabel === 'Proper noun' || token.b < end || content.slice(token.b, token.e) !== token.s)
      return null;
    if (token.s !== word && (token.d !== word || glyphs(token.s) !== expected)) return null;
    if (bareKanji && isGluedSingleKanji(content, token.b, token.e)) return null;
    const kana = token.r ? toHiragana(token.r) : token.s === word ? reading : '';
    if (!/^[ぁ-ゖー・]+$/u.test(kana) || (token.s === word && kana !== reading)) return null;
    if (answer && (token.s !== answer || kana !== cue)) return null;
    answer = token.s;
    cue = kana;
    chunks.push(content.slice(end, token.b));
    end = token.e;
  }
  chunks.push(content.slice(end));
  if (!answer || chunks.some((text) => text.includes(word) || text.includes(answer))) return null;
  return { answer, cue, chunks };
}
