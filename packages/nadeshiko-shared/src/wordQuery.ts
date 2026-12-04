/**
 * Whether a search query can be one dictionary word: Japanese script only, no spaces or punctuation, at most 16
 * characters. The site uses it to show a word's dictionary entry (task 47) and its alert buttons; the API uses it to
 * accept a word alert (task 52). Shared so the button never offers what the API refuses.
 */

/** Longest query that can be a single dictionary word; anything longer is a phrase. */
export const MAX_WORD_LENGTH = 16;

const JAPANESE_WORD = /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー々〆ヶ]+$/u;

export function isWordQuery(query: string): boolean {
  const text = query.trim();
  const length = [...text].length;
  return length > 0 && length <= MAX_WORD_LENGTH && JAPANESE_WORD.test(text);
}

/** A word's search page; a `CONTAINS` search finds it inside longer words (`?match=contains`, task 43). Shared so the
 * site's links and the API's email links are the same URL. */
export function wordSearchPath(word: string, matchMode?: string | null): string {
  const path = `/search/${encodeURIComponent(word)}`;
  return matchMode === 'CONTAINS' ? `${path}?match=contains` : path;
}

/** Longest English query looked up in the dictionary's meanings (task 62); longer text is a sentence search. */
export const MAX_ENGLISH_QUERY_LENGTH = 40;
/** Most words in an English query looked up in the dictionary's meanings (`put into the mouth`). */
export const MAX_ENGLISH_QUERY_WORDS = 4;

const ENGLISH_QUERY = /^[A-Za-z][A-Za-z' -]*$/;

/**
 * Whether a search query can be looked up as an English meaning (`eat`, `to eat`, `have a meal`): Latin letters,
 * spaces, apostrophes and hyphens only, a few words at most. The site uses it to ask for the English → Japanese
 * entry (task 62); the API refuses anything else, so both agree.
 */
export function isEnglishWordQuery(query: string): boolean {
  const text = query.trim();
  if (text.length === 0 || text.length > MAX_ENGLISH_QUERY_LENGTH || !ENGLISH_QUERY.test(text)) return false;
  return text.split(/\s+/).length <= MAX_ENGLISH_QUERY_WORDS;
}
