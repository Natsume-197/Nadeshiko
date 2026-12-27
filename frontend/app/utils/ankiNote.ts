import type { NoteFile } from '@brigadasos/nadeshiko-shared/ankiAddon';
import {
  type AnkiField,
  escapeHtml,
  SENTENCE_PLACEHOLDERS,
  type SentencePlaceholder,
  type SentenceValues,
  sentenceValues,
  WORD_PLACEHOLDERS,
  type WordPlaceholder,
} from '@brigadasos/nadeshiko-shared/ankiFields';
import type { SearchResult } from '~/types/search';
import type { MinedWord } from '~/utils/ankiWord';
import { attenuatedFilename, exportGain, fetchAttenuatedAudio } from '~/utils/media';

/** What goes into a note of Anki: its fields filled as the reader's profile says, and the files they name. */

/** What fills a note: a sentence, and its word when there is one and the reader wants it written. */
export interface NoteContent {
  sentence: SearchResult;
  word: MinedWord | null;
  /** The sentence with its word marked. It is context, so it is written without the word too. */
  highlight?: string;
  /** The title in the reader's language. */
  mediaTitle: string;
}

export type FileKind = 'image' | 'audio' | 'word-audio';
/** The files of a note, or the names they were given. One that is not there leaves its field as it is. */
export type NoteFiles<File = NoteFile> = Partial<Record<FileKind, File | null>>;

/** What a sentence writes on this site: its links come back here. */
export const siteValues = (sentence: SearchResult, mediaTitle: string, names: NoteFiles<string>): SentenceValues =>
  sentenceValues(sentence, { ...names, mediaTitle, origin: window.location.origin });

/** Anki renders fields as HTML: plain text is escaped here, and what carries markup was where it was made. */
function wordValues(word: MinedWord, audio: string | null | undefined): Record<WordPlaceholder, string | undefined> {
  const plain = (text: string | undefined) => text && escapeHtml(text);
  return {
    word: plain(word.word),
    'word-reading': plain(word.reading),
    'word-reading-hiragana': plain(word.readingHiragana),
    'word-reading-katakana': plain(word.readingKatakana),
    'word-furigana': plain(word.furigana),
    'word-surface': plain(word.surface),
    'word-dictionary': plain(word.dictionaryForm),
    'word-pitch-num': plain(word.pitchPositions),
    'word-pitch-categories': plain(word.pitchCategories),
    'word-frequency': plain(word.frequency),
    'word-jlpt': plain(word.jlpt),
    'word-pitch': word.pitch,
    'word-info': word.info,
    'word-audio': audio ? `[sound:${audio}]` : undefined,
    definition: word.definition,
    'definition-first': word.definitionFirst,
  };
}

const ONE_DICTIONARY = 'definition:';
const PLACEHOLDER = new RegExp(
  `\\{(empty|${ONE_DICTIONARY}[^}]+|${[...SENTENCE_PLACEHOLDERS, ...WORD_PLACEHOLDERS].join('|')})\\}`,
  'g',
);
const isOfSentence = (name: string): name is SentencePlaceholder =>
  (SENTENCE_PLACEHOLDERS as readonly string[]).includes(name);

/**
 * The fields to write. One where nothing has anything to say stays as it is, so a card never loses what it had; only
 * `{empty}`, and a dictionary that does not have the word, clear it. Without a word, a field that asks for one is not
 * touched at all: half of it would wipe the glossary that another tool wrote there.
 */
export function noteFields(
  fields: readonly AnkiField[],
  { sentence, word, highlight, mediaTitle }: NoteContent,
  names: NoteFiles<string>,
): Record<string, string> {
  const ofSentence = { ...siteValues(sentence, mediaTitle, names), content_jp_highlight: highlight };
  const ofWord = word && wordValues(word, names['word-audio']);
  const filled: Record<string, string> = {};
  for (const { key, value } of fields) {
    let says = false;
    let lacksWord = false;
    const html = (value ?? '').replace(PLACEHOLDER, (_, name: string) => {
      let text: string | undefined;
      if (name === 'empty') text = '';
      else if (isOfSentence(name)) text = ofSentence[name] || undefined;
      else if (!ofWord) lacksWord = true;
      // Kept, it would be what the dictionary says of another word.
      else if (name.startsWith(ONE_DICTIONARY))
        text = word?.definitionsByDictionary?.[name.slice(ONE_DICTIONARY.length)] ?? '';
      else text = ofWord[name as WordPlaceholder] || undefined;
      says ||= text !== undefined;
      return text ?? '';
    });
    if (says && !lacksWord) filled[key] = html;
  }
  return filled;
}

async function base64Of(blob: Blob): Promise<string> {
  const url = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
  return url.slice(url.indexOf(',') + 1);
}

/**
 * A sentence's sound as it goes to Anki: the site's file, or one made in this page when the reader lowers the volume or
 * joined the sentence to its neighbours. Throws when it can't be lowered: neither the louder one nor none is what they
 * asked for. With `mono`, one made here weighs half.
 */
export async function sentenceAudio(
  { segment, blobAudio, blobAudioUrl }: SearchResult,
  volume: number | undefined,
  mono = false,
): Promise<NoteFile | null> {
  const joined = blobAudioUrl && blobAudio ? blobAudio : null;
  const source = joined ?? segment.urls.audioUrl;
  const gain = exportGain(volume);
  if (!source) return null;
  if (gain < 1) {
    const name = attenuatedFilename(`${segment.publicId}${joined ? '.expanded' : ''}.mp3`, gain);
    return { name, data: await base64Of(await fetchAttenuatedAudio(source, gain)) };
  }
  if (joined) {
    return {
      name: `${segment.publicId}.wav`,
      data: await base64Of(mono ? await fetchAttenuatedAudio(joined, 1) : joined),
    };
  }
  return { name: `${segment.publicId}.mp3`, url: segment.urls.audioUrl };
}

/** The files that a profile's fields ask for. Those of a note that `travels` through our server weigh less. */
export async function noteFiles(
  { fields, exportVolume }: { fields: readonly AnkiField[]; exportVolume?: number },
  { sentence, word }: NoteContent,
  travels = false,
): Promise<NoteFiles> {
  const asksFor = (placeholder: string) => fields.some(({ value }) => value?.includes(`{${placeholder}}`));
  const { publicId, urls } = sentence.segment;
  return {
    image: asksFor('image') ? { name: `${publicId}.webp`, url: urls.imageUrl } : null,
    audio: asksFor('sentence-audio') ? await sentenceAudio(sentence, exportVolume, travels) : null,
    'word-audio':
      asksFor('word-audio') && word?.audioUrl && word.audioFilename
        ? { name: word.audioFilename, url: word.audioUrl }
        : null,
  };
}
