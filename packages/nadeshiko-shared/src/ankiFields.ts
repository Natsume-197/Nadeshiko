import { episodeUnitName, withChapterTitle } from './episodeName';

/**
 * What a sentence writes in the fields of an Anki note. One copy, for the site and for the API: a scene changed from
 * inside Anki (task 73) must leave the note like one the site fills.
 */

/** Escape third-party dictionary text at the HTML-field boundary; Anki stores and renders fields as HTML. */
export function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/**
 * Format milliseconds to H:MM:SS display string.
 */
export function formatMs(ms: number): string {
  const totalSeconds = Math.floor(ms / 1000);
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = totalSeconds % 60;
  return `${h}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
}

/** A run of text with optional ruby over it: the card, the entry and the note draw from this one idea of
 * furigana. */
export interface FuriganaSegment {
  text: string;
  reading: string;
}

/** What is needed of a token to write it: its text, where it is in the sentence, and its aligned ruby. */
export interface WrittenToken {
  s: string;
  b: number;
  e: number;
  f?: Array<{ t: string; r?: string }>;
}

/**
 * Use the token's aligned ruby; without `f`, render the surface bare rather than attempting local kana alignment.
 */
export function furiganaOf(token: WrittenToken): FuriganaSegment[] {
  if (!token.f || token.f.length === 0) return [{ text: token.s, reading: '' }];
  return token.f.map((segment) => ({ text: segment.t, reading: segment.r ?? '' }));
}

/** Append Anki ruby notation using the preceding output character to decide whether a separator is needed. */
function appendAnkiFurigana(result: string, segments: FuriganaSegment[]): string {
  for (const seg of segments) {
    // The separator delimits preceding kana; do not add it at the start or after existing whitespace, where
    // Anki would render a doubled gap.
    const separator = seg.reading && result !== '' && !/\s$/.test(result) ? ' ' : '';
    result += seg.reading ? `${separator}${seg.text}[${seg.reading}]` : seg.text;
  }
  return result;
}

/** Standalone Anki furigana notation using the same separator rules as sentence export. */
export function furiganaNotation(segments: FuriganaSegment[]): string {
  return appendAnkiFurigana('', segments);
}

/**
 * Render a tokenized sentence in Anki furigana notation, e.g.
 * `そっか　10 年[ねん] 前[まえ]の 初恋[はつこい]`. Each kanji run is followed by its
 * reading in brackets and prefixed with a separator space (the Anki convention
 * for delimiting where the previous word's kana ends). Gaps between tokens
 * (spaces, punctuation) are copied verbatim from the original content.
 *
 * `marked` are the tokens, by their place, to put inside `<b>`.
 */
export function tokensToAnkiFurigana(
  content: string,
  tokens: readonly WrittenToken[],
  marked: readonly number[] = [],
): string {
  let result = '';
  let pos = 0;

  for (const [i, token] of tokens.entries()) {
    if (token.b > pos) {
      result += content.slice(pos, token.b);
    }
    const before = result.length;
    result = appendAnkiFurigana(result, furiganaOf(token));
    if (marked.includes(i)) result = `${result.slice(0, before)}<b>${result.slice(before)}</b>`;
    pos = token.e;
  }

  if (pos < content.length) {
    result += content.slice(pos);
  }

  return result;
}

/**
 * Mark the tokens by their offsets, not a substring search. Require `text.slice(b, e) === token.s`; rebased or
 * stale offsets that do not match leave their part of the sentence plain.
 */
export function markedSentence(text: string, tokens: readonly WrittenToken[]): string {
  if (!text) return '';
  let html = '';
  let pos = 0;
  for (const { b, e, s } of tokens) {
    if (!s || !Number.isInteger(b) || b < pos || text.slice(b, e) !== s) continue;
    // Use conventional `<b>` markup without forced colors so existing Anki templates style the target. Keep
    // `.nd-target` as a customization hook.
    html += `${escapeHtml(text.slice(pos, b))}<b class="nd-target">${escapeHtml(s)}</b>`;
    pos = e;
  }
  return `<div>${html}${escapeHtml(text.slice(pos))}</div>`;
}

/** The placeholders of a profile that a sentence fills. */
export const SENTENCE_PLACEHOLDERS = [
  'sentence-jp',
  'content_jp_highlight',
  'sentence-furigana',
  'sentence-es',
  'sentence-en',
  'sentence-audio',
  'sentence-info',
  'image',
] as const;
export type SentencePlaceholder = (typeof SENTENCE_PLACEHOLDERS)[number];
/** HTML for each of them. One without it has nothing to write. */
export type SentenceValues = Partial<Record<SentencePlaceholder, string>>;

/** The ones that a word fills. Besides them, `{definition:<dictionary>}` is what one of its dictionaries says. */
export const WORD_PLACEHOLDERS = [
  'word',
  'word-reading',
  'word-reading-hiragana',
  'word-reading-katakana',
  'word-furigana',
  'word-audio',
  'word-pitch',
  'word-pitch-num',
  'word-pitch-categories',
  'word-frequency',
  'word-jlpt',
  'word-info',
  'word-surface',
  'word-dictionary',
  'definition',
  'definition-first',
] as const;
export type WordPlaceholder = (typeof WORD_PLACEHOLDERS)[number];

const SENTENCE_PLACEHOLDER = `\\{(?:${SENTENCE_PLACEHOLDERS.join('|')})\\}`;
const SENTENCE_ONLY_PATTERN = new RegExp(SENTENCE_PLACEHOLDER);
const ANY_WORD_PATTERN = new RegExp(`\\{(?:definition:[^}]+|${WORD_PLACEHOLDERS.join('|')})\\}`);

export interface AnkiField {
  key: string;
  value: string;
}

/** Returns the profile's field mappings that populate sentence/media context without touching word/glossary fields. */
export function getSentenceMappedFields(profile: { fields?: AnkiField[] | null } | null | undefined): AnkiField[] {
  if (!profile?.fields?.length) return [];
  return profile.fields.filter(
    (field) =>
      Boolean(field.key?.trim()) &&
      Boolean(field.value?.trim()) &&
      SENTENCE_ONLY_PATTERN.test(field.value) &&
      !ANY_WORD_PATTERN.test(field.value),
  );
}

interface Written {
  content?: string | null;
}

/** A sentence with its title, as search gives it. */
export interface WrittenScene {
  segment: {
    publicId: string;
    episode: number;
    episodeTitle?: string | null;
    startTimeMs: number;
    textJa: { content: string; tokens?: WrittenToken[] | null };
    textEn?: Written | null;
    textEs?: Written | null;
  };
  media: { airingFormat?: string; category?: string };
}

export interface SentenceContext {
  /** Names the files have in Anki. */
  image?: string | null;
  audio?: string | null;
  /** The title in the reader's language. */
  mediaTitle: string;
  /** The site's address, without a slash at the end. */
  origin: string;
  /** The tokens that are the word, when it is known. */
  word?: readonly WrittenToken[];
}

/** What a sentence writes in place of each placeholder. */
export function sentenceValues({ segment, media }: WrittenScene, context: SentenceContext): SentenceValues {
  const { image, audio, mediaTitle, origin, word = [] } = context;
  const text = segment.textJa.content;
  const values: SentenceValues = {
    'sentence-jp': `<div>${escapeHtml(text)}</div>`,
    content_jp_highlight: markedSentence(text, word),
    // Escape after: token offsets index the raw text, and the notation adds only brackets and spaces.
    'sentence-furigana': escapeHtml(tokensToAnkiFurigana(text, segment.textJa.tokens ?? [])),
  };
  if (segment.textEs?.content) values['sentence-es'] = `<div>${escapeHtml(segment.textEs.content)}</div>`;
  if (segment.textEn?.content) values['sentence-en'] = `<div>${escapeHtml(segment.textEn.content)}</div>`;
  if (image) values.image = `<img src="${escapeHtml(image)}">`;
  if (audio) values['sentence-audio'] = `[sound:${audio}]`;
  const episode =
    media.airingFormat === 'MOVIE'
      ? 'Movie'
      : withChapterTitle(`${episodeUnitName(media)} ${segment.episode}`, media, segment.episodeTitle);
  values['sentence-info'] =
    `<hr><small>${escapeHtml(mediaTitle)}・${escapeHtml(episode)}, Timestamp: ${formatMs(segment.startTimeMs)}` +
    `<br><a href="${escapeHtml(`${origin}/sentence/${segment.publicId}`)}">View on Nadeshiko</a></small>`;
  return values;
}

/** The fields of a note with another sentence in them, and what they had. One that would say nothing stays as it is. */
export function rescueFields(
  original: Record<string, string>,
  targetFields: readonly AnkiField[],
  values: SentenceValues,
): { fieldsNew: Record<string, string>; previousFields: Record<string, string> } {
  const fieldsNew: Record<string, string> = {};
  const previousFields: Record<string, string> = {};
  for (const field of targetFields) {
    let resolvedAny = false;
    const next = field.value.replace(new RegExp(SENTENCE_PLACEHOLDER, 'g'), (token) => {
      const value = values[token.slice(1, -1) as SentencePlaceholder];
      if (value === undefined) return '';
      resolvedAny = true;
      return value;
    });
    if (resolvedAny) {
      fieldsNew[field.key] = next;
      previousFields[field.key] = original[field.key] ?? '';
    }
  }
  return { fieldsNew, previousFields };
}
