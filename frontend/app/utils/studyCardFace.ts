import type { SearchResult } from '~/types/search';
import type { Media } from '@brigadasos/nadeshiko-sdk';
import { toHiragana } from '#shared/utils/wordEntry';
import type { TranslationLanguage } from '~/composables/useTranslationLanguages';
import { escapeHtml, pitchAudioFilename } from '~/utils/ankiWord';
import { episodeLabel } from '~/utils/media';
import { formatMs } from '~/utils/misc';
import { PITCH_DOT_RADIUS, PITCH_TEXT_Y, pitchDrawing } from '~/utils/pitchGraph';
import { buildSentencePath } from '~/utils/routes';
import { segmentTextHtml } from '~/utils/safeHighlight';
import { shownScene, type StudyCard, type StudyOptions } from '~/utils/study';
import { linkParts } from '~/utils/textLinks';
import {
  type FuriganaSegment,
  furiganaNotation,
  furiganaOf,
  type MatchSpan,
  matchRuns,
  type SlimToken,
} from '~/utils/tokenEnrichment';
import {
  type CardSense,
  cardSenses,
  type GlossPreference,
  headwordFurigana,
  type PitchPatternView,
  pitchPatterns,
} from '~/utils/wordCard';

/** A study card's content as the HTML an Anki field holds. */

/** A picture or a sound, and the name it takes inside Anki: the same one the site's Anki export gives it. */
export interface FaceFile {
  url: string;
  name: string;
}

export interface FaceContext {
  preference: GlossPreference;
  /** The translations this reader reads, in order. One that is covered shows when it is tapped. */
  translations: ReadonlyArray<{ language: TranslationLanguage; covered: boolean }>;
  mediaName: (media: Pick<Media, 'nameEn' | 'nameJa' | 'nameRomaji'>) => string;
  t: (key: string, values?: Record<string, unknown>) => string;
  /** The site's address, for the link back to the sentence. */
  origin: string;
}

export interface CardFace {
  word: string;
  /** The word said alone, when the reader brought it from another app. */
  wordAudio: string;
  /** `食[た]べる`, Anki's own notation. */
  furigana: string;
  reading: string;
  pitch: string;
  meaning: string;
  note: string;
  sentence: string;
  sentenceFurigana: string;
  translation: string;
  picture: string;
  sentenceAudio: string;
  source: string;
  link: string;
}

export type FaceCard = Pick<StudyCard, 'word' | 'scene' | 'own' | 'wordSound' | 'meaning' | 'note'>;

/** What a card calls a file: its name inside Anki, its address on the site, or null to leave it out. */
export type FilePlace = (file: FaceFile) => string | null;

/** How big the text of a card is, for each of the sizes that the reader can choose. */
export const TEXT_SCALE: Record<StudyOptions['textSize'], number> = {
  small: 0.85,
  normal: 1,
  large: 1.15,
  largest: 1.3,
};

/** Meanings of a word that show at once, and with the rest of them. */
export const SENSES = 3;
export const MAX_SENSES = 12;

const HAS_KANJI = /\p{Script=Han}/u;
const HAS_LETTERS = /[\p{Script=Latin}\p{N}]/u;

/** Where a scene is from, in a line. */
export const sceneSource = (
  { segment, media }: Pick<SearchResult, 'segment' | 'media'>,
  { mediaName, t }: Pick<FaceContext, 'mediaName' | 't'>,
  withTime = true,
): string =>
  [
    mediaName(media),
    episodeLabel(t, media, segment.episode, segment.episodeTitle),
    withTime && formatMs(segment.startTimeMs),
  ]
    .filter(Boolean)
    .join(' · ');

/** How to read the word: hiragana for kanji, the dictionary's own kana for letters and numbers (ＣＤ), and nothing for a
 * word already written in kana. */
export function wordReading({ headword, reading }: Pick<StudyCard['word'], 'headword' | 'reading'>): string {
  if (HAS_KANJI.test(headword)) return toHiragana(reading ?? '');
  return HAS_LETTERS.test(headword) ? (reading ?? '') : '';
}

const lines = (text: string) => escapeHtml(text).replace(/\r?\n/g, '<br>');
const noteHtml = (note: string) =>
  linkParts(note)
    .map(({ text, href }) => (href ? `<a href="${escapeHtml(href)}">${escapeHtml(text)}</a>` : lines(text)))
    .join('');

function wordAudio(card: FaceCard, pattern: PitchPatternView): FaceFile | null {
  if (!pattern.audioUrl) return null;
  const { reading, headword } = card.word;
  return { url: pattern.audioUrl, name: pitchAudioFilename(reading ?? headword, pattern.downstep, pattern.audioUrl) };
}

/** The reader's own files are called by their name here, which ends their address. */
const ownFile = (url: string | null | undefined): FaceFile | null =>
  url ? { url, name: url.slice(url.lastIndexOf('/') + 1) } : null;

/** The files a card shows. */
export function faceFiles(card: FaceCard): {
  picture: FaceFile | null;
  sound: FaceFile | null;
  /** The recording the reader brought. */
  word: FaceFile | null;
  words: FaceFile[];
} {
  const { scene, own } = card;
  const file = (url: string | null, extension: string): FaceFile | null => {
    if (own || !url) return ownFile(url);
    return { url, name: `${scene?.segment.publicId}.${extension}` };
  };
  const { picture = null, sound = null } = shownScene(card) ?? {};
  return {
    picture: file(picture, 'webp'),
    sound: file(sound, 'mp3'),
    word: ownFile(card.wordSound),
    words: pitchPatterns(card.word, card.word.reading).flatMap((pattern) => wordAudio(card, pattern) ?? []),
  };
}

function pitchHtml(card: FaceCard, place: FilePlace): string {
  return pitchPatterns(card.word, card.word.reading)
    .map((pattern) => {
      const { kind, points, width, height, path, label } = pitchDrawing(pattern.morae, pattern.downstep);
      const marks = points.map(({ x, y, text, particle }) =>
        particle
          ? `<circle class="nd-pitch-next" cx="${x}" cy="${y}" r="${PITCH_DOT_RADIUS}"/>`
          : `<circle class="nd-pitch-dot" cx="${x}" cy="${y}" r="${PITCH_DOT_RADIUS}"/>` +
            `<text class="nd-pitch-kana" x="${x}" y="${PITCH_TEXT_Y}">${escapeHtml(text)}</text>`,
      );
      const file = wordAudio(card, pattern);
      const src = file && place(file);
      const sound = src ? `<audio preload="none" src="${escapeHtml(src)}"></audio>` : '';
      return (
        `<span class="nd-pattern${sound ? ' nd-has-audio tappable' : ''}">${sound}` +
        `<svg class="nd-${kind}" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" ` +
        `aria-label="${escapeHtml(label)}"><path class="nd-pitch-line" d="${path}"/>${marks.join('')}</svg></span>`
      );
    })
    .join('');
}

function sensesHtml(senses: readonly CardSense[], from: number, numbered: boolean): string {
  const items = senses.map((sense, index) => {
    const number = numbered ? `<span class="nd-number">${from + index}</span>` : '';
    const pos = sense.partsOfSpeech.map((tag) => tag.label).join(', ');
    const texts = sense.glosses.map((gloss) => `<span lang="${gloss.lang}">${escapeHtml(gloss.text)}</span>`).join('');
    return `<li>${number}<span class="nd-gloss">${pos ? `<span class="nd-pos">${escapeHtml(pos)}</span>` : ''}${texts}</span></li>`;
  });
  return `<ol class="nd-senses">${items.join('')}</ol>`;
}

/** The sentence with its readings, in Anki's notation, and the word in bold: whole, as a reading cannot be cut. */
function sentenceFuriganaHtml(content: string, tokens: readonly SlimToken[], spans: readonly MatchSpan[]): string {
  const parts: Array<{ bold: boolean; segments: FuriganaSegment[] }> = [];
  const add = (from: number, to: number, segments: FuriganaSegment[]) => {
    if (from === to) return;
    const bold = spans.some((span) => span.kind === 'word' && span.b < to && from < span.e);
    const last = parts.at(-1);
    if (last?.bold === bold) last.segments.push(...segments);
    else parts.push({ bold, segments: [...segments] });
  };
  let at = 0;
  for (const token of tokens) {
    add(at, token.b, [{ text: content.slice(at, token.b), reading: '' }]);
    let from = token.b;
    for (const segment of furiganaOf(token)) {
      add(from, from + segment.text.length, [segment]);
      from += segment.text.length;
    }
    at = token.e;
  }
  add(at, content.length, [{ text: content.slice(at), reading: '' }]);
  return parts
    .map(({ bold, segments }) => {
      const text = escapeHtml(furiganaNotation(segments));
      return bold ? `<b>${text}</b>` : text;
    })
    .join('');
}

function meaningHtml(card: FaceCard, { preference, t }: FaceContext): string {
  if (card.meaning) return `<div class="nd-own">${lines(card.meaning)}</div>`;
  const senses = cardSenses(card.word, preference, MAX_SENSES);
  if (senses.length === 0) return '';
  const numbered = senses.length > 1;
  const more = senses.slice(SENSES);
  return (
    sensesHtml(senses.slice(0, SENSES), 1, numbered) +
    (more.length > 0
      ? `<details class="nd-more"><summary class="tappable">${escapeHtml(t('study.review.moreMeanings', { count: more.length }))}</summary>` +
        `${sensesHtml(more, SENSES + 1, numbered)}</details>`
      : '')
  );
}

function translationHtml(lines: Array<{ language: string; html: string; covered: boolean }>, cover: string): string {
  return lines
    .map(({ language, html, covered }) => {
      const line = `<div lang="${language.toLowerCase()}">${html}</div>`;
      return covered
        ? `<details class="nd-covered"><summary class="tappable">${escapeHtml(cover)}</summary>${line}</details>`
        : line;
    })
    .join('');
}

/** What a card says of its scene: what it means, where it is from, and where to find it. */
function aboutScene(
  { scene, own }: FaceCard,
  { mediaName, translations, t, origin }: FaceContext,
): Pick<CardFace, 'translation' | 'source' | 'link'> {
  const cover = t('study.review.showTranslation');
  if (own) {
    // It says nowhere which language it is in, so it goes like any of those they read.
    const isRead = own.translation && translations.length > 0;
    const covered = translations.some((one) => one.covered);
    const line = isRead ? [{ language: 'und', html: lines(own.translation ?? ''), covered }] : [];
    return { translation: translationHtml(line, cover), source: '', link: '' };
  }
  if (!scene) return { translation: '', source: '', link: '' };
  const { segment } = scene;
  const texts = { EN: segment.textEn, ES: segment.textEs };
  return {
    translation: translationHtml(
      translations
        .filter(({ language }) => texts[language]?.content)
        .map(({ language, covered }) => ({ language, covered, html: segmentTextHtml(texts[language]) })),
      cover,
    ),
    source: escapeHtml(sceneSource(scene, { mediaName, t })),
    link: `${origin}${buildSentencePath(segment.publicId)}`,
  };
}

export function cardFace(card: FaceCard, context: FaceContext, place: FilePlace = (file) => file.name): CardFace {
  const { word } = card;
  const ruby = headwordFurigana(word);
  const reading = wordReading(word);
  const unread = reading !== '' && !ruby.some((part) => part.reading);
  const files = faceFiles(card);
  const sentence = shownScene(card)?.sentence;
  const picture = files.picture && place(files.picture);
  const soundTag = (file: FaceFile | null) => {
    const sound = file && place(file);
    return sound ? `[sound:${sound}]` : '';
  };
  return {
    word: escapeHtml(word.headword),
    wordAudio: soundTag(files.word),
    furigana: escapeHtml(
      unread ? `${word.headword}[${reading}]` : ruby.length > 0 ? furiganaNotation(ruby) : word.headword,
    ),
    reading: escapeHtml(reading),
    pitch: pitchHtml(card, place),
    meaning: meaningHtml(card, context),
    note: noteHtml(card.note ?? ''),
    sentence: matchRuns(sentence?.content ?? '', 0, sentence?.matchSpans ?? [])
      .map((run) => (run.classes['nd-word-hit'] ? `<b>${escapeHtml(run.text)}</b>` : escapeHtml(run.text)))
      .join(''),
    sentenceFurigana: sentence?.tokens
      ? sentenceFuriganaHtml(sentence.content, sentence.tokens, sentence.matchSpans)
      : '',
    picture: picture ? `<img src="${escapeHtml(picture)}">` : '',
    sentenceAudio: soundTag(files.sound),
    ...aboutScene(card, context),
  };
}
