import { fillTemplate } from '@brigadasos/nadeshiko-shared/ankiTemplate';
import type { CardTemplateId } from '#shared/utils/cardTemplates';
import { toHiragana } from '#shared/utils/wordEntry';
import { definitionHtml, escapeHtml, minedWord } from '~/utils/ankiWord';
import { replayButton } from '~/utils/cardFrame';
import { cardFace, type FaceCard, faceFiles, type FaceContext, type FilePlace } from '~/utils/studyCardFace';
import type { CardFront } from '~/utils/studyNoteType';
import type { DictionaryPage } from '~/utils/cardDictionaries';
import { cardSenses } from '~/utils/wordCard';
import { yomitanHtml } from '~/utils/yomitanHtml';

/** The reader's cards in the templates of the Anki community. */

/** A template as its author wrote it. */
export interface CardTemplate {
  id: number;
  name: string;
  /** What its author calls the card. */
  card: string;
  fields: string[];
  front: string;
  back: string;
  css: string;
  /** Only in the original: the files it needs next to it, and whose it is with its license, whole. */
  files?: string[];
  license?: string;
}

interface Parts {
  word: string;
  furigana: string;
  reading: string;
  wordAudio: string;
  definition: string;
  /** What the other dictionaries say. */
  glossary: string;
  note: string;
  sentence: string;
  sentenceFurigana: string;
  translation: string;
  sentenceAudio: string;
  picture: string;
  /** `0, 3`: the last high mora of each accent. */
  pitchPositions: string;
  pitchCategories: string;
  /** The word's rank as a number, and as the list these templates open. */
  rank: string;
  ranks: string;
  source: string;
  asksSentence: string;
  asksBoth: string;
  asksHint: string;
}

const LAPIS = {
  word: 'Expression',
  furigana: 'ExpressionFurigana',
  reading: 'ExpressionReading',
  wordAudio: 'ExpressionAudio',
  definition: 'MainDefinition',
  glossary: 'Glossary',
  sentence: 'Sentence',
  sentenceFurigana: 'SentenceFurigana',
  sentenceAudio: 'SentenceAudio',
  picture: 'Picture',
  pitchPositions: 'PitchPosition',
  pitchCategories: 'PitchCategories',
  rank: 'FreqSort',
  ranks: 'Frequency',
  source: 'MiscInfo',
  asksSentence: 'IsSentenceCard',
  asksBoth: 'IsWordAndSentenceCard',
  asksHint: 'IsClickCard',
} as const;

/** What each template calls the parts of a card. */
const FIELDS: Record<CardTemplateId, Partial<Record<keyof Parts, string>>> = {
  lapis: LAPIS,
  kiku: { ...LAPIS, translation: 'SentenceTranslation' },
  senren: {
    word: 'word',
    reading: 'reading',
    wordAudio: 'wordAudio',
    definition: 'definition',
    glossary: 'glossary',
    note: 'notes',
    sentence: 'sentence',
    sentenceFurigana: 'sentenceFurigana',
    translation: 'sentenceTranslation',
    sentenceAudio: 'sentenceAudio',
    picture: 'picture',
    pitchPositions: 'pitchPositions',
    pitchCategories: 'pitchCategories',
    rank: 'freqSort',
    ranks: 'frequencies',
    source: 'miscInfo',
    asksSentence: 'sentenceCard',
  },
};

/** These templates, and our own card in Anki, cover the picture of a card with this tag until it is tapped. */
export const SENSITIVE_TAG = 'NSFW';
export const CARD_TAG = 'nadeshiko';

/** What Anki itself tells a card. */
export const ankiFields = (key: string, tags: readonly string[]): Array<[string, string]> => [
  ['Tags', tags.join(' ')],
  ['Deck', 'Nadeshiko'],
  ['Subdeck', 'Nadeshiko'],
  ['CardID', key.split(':', 1)[0] ?? ''],
];

const under = (html: string) =>
  `<div style="margin-top:0.8em;padding-top:0.6em;border-top:1px solid rgba(128,128,128,0.35);font-size:0.95em">${html}</div>`;

/** The meanings as the site writes them for Anki. Which language they are in goes without saying when it is only one. */
function definition(card: FaceCard, context: FaceContext): string {
  const senses = cardSenses(card.word, context.preference);
  const oneLanguage = new Set(senses.flatMap((sense) => sense.glosses.map((gloss) => gloss.lang))).size === 1;
  return definitionHtml(
    oneLanguage
      ? senses.map((sense) => ({ ...sense, glosses: sense.glosses.map((gloss) => ({ ...gloss, label: '' })) }))
      : senses,
  );
}

/** Dictionaries as Yomitan writes them: by this the templates tell one from another, and give them their pages. */
function glossaryHtml(pages: readonly DictionaryPage[]): string {
  if (pages.length === 0) return '';
  const items = pages.map(({ name, senses }) => {
    const written = senses.map((sense) => {
      const kinds = sense.partsOfSpeech.map(({ label }) => label).join(', ');
      const texts = sense.glosses.map(
        ({ lang, text, structuredContent }) =>
          `<div lang="${lang}">${structuredContent === undefined ? escapeHtml(text) : yomitanHtml(structuredContent)}</div>`,
      );
      return `${kinds ? `<small>${escapeHtml(kinds)}</small>` : ''}${texts.join('')}`;
    });
    const [only = ''] = written;
    const says = written.length === 1 ? only : `<ol>${written.map((one) => `<li>${one}</li>`).join('')}</ol>`;
    return `<li data-dictionary="${escapeHtml(name)}"><i>(${escapeHtml(name)})</i> <div>${says}</div></li>`;
  });
  return `<div style="text-align: left;" class="yomitan-glossary"><ol>${items.join('')}</ol></div>`;
}

/** Senren draws the accent over the reading, so a word already in kana that has one brings itself as its reading. */
function kanaOf({ headword, reading }: FaceCard['word'], hasAccent: boolean): string {
  if (reading && toHiragana(reading) !== toHiragana(headword)) return escapeHtml(reading);
  return hasAccent ? escapeHtml(headword) : '';
}

/** The fields of one card, by the names its template gives them. */
export function templateFields(
  id: CardTemplateId,
  card: FaceCard,
  context: FaceContext,
  front: CardFront,
  place?: FilePlace,
  /** What the reader's dictionaries say, in their order. Without any of theirs, ours goes as always. */
  pages: readonly DictionaryPage[] = [],
): Map<string, string> {
  const fields = FIELDS[id];
  const face = cardFace(card, context, place);
  const mined = minedWord(card.word, null, context.preference);
  const recording = faceFiles(card).words.find((file) => file.name === mined.audioFilename);
  const recordingPlace = recording && (place ? place(recording) : recording.name);
  // One of these has no card with both on the front. The sentence alone tells the word apart too.
  const asks = !face.sentence ? 'word' : front === 'both' && !fields.asksBoth ? 'sentence' : front;
  const parts: Parts = {
    word: face.word,
    furigana: face.furigana,
    reading: face.reading || (id === 'senren' ? kanaOf(card.word, mined.pitchPositions !== '') : ''),
    // The recording the reader already had goes before the dictionary's.
    wordAudio: face.wordAudio || (recordingPlace ? `[sound:${recordingPlace}]` : ''),
    definition: card.meaning ? face.meaning : glossaryHtml(pages.slice(0, 1)) || definition(card, context),
    glossary: card.meaning ? '' : glossaryHtml(pages.slice(1)),
    note: face.note,
    sentence: face.sentence,
    sentenceFurigana: face.sentenceFurigana,
    translation: face.translation,
    sentenceAudio: face.sentenceAudio,
    picture: face.picture,
    pitchPositions: mined.pitchPositions,
    pitchCategories: mined.pitchCategories,
    rank: mined.frequency,
    ranks: mined.frequency ? `<ul style="text-align: left;"><li>Nadeshiko: ${mined.frequency}</li></ul>` : '',
    source: face.link ? `<a href="${face.link}">${face.source}</a>` : face.source,
    asksSentence: asks === 'sentence' ? 'x' : '',
    asksBoth: asks === 'both' ? 'x' : '',
    // The one without it opens the sentence with a tap on the word in all its cards.
    asksHint: asks === 'hint' ? 'x' : '',
  };
  // What the template has no place for goes under the meaning instead of getting lost. The note by its name, or it would
  // read as one more thing that the word means.
  if (!fields.translation && parts.translation) parts.definition += under(parts.translation);
  if (!fields.note && parts.note) {
    const name = `<div style="font-size:0.8em;opacity:0.7">${escapeHtml(context.t('study.edit.note'))}</div>`;
    parts.definition += under(name + parts.note);
  }
  const named = (Object.keys(fields) as Array<keyof Parts>).filter((part) => part !== 'glossary' || parts.glossary);
  return new Map(named.map((part) => [fields[part] as string, parts[part]]));
}

/**
 * Senren folds the note away behind a small button, where nobody looks for the one that came with a deck, and once open it
 * goes over the meaning without saying that it is a note. So here it is open, however many lines it takes, and says so.
 * Whoever wants it folded still has that in the settings of Senren, which go before this.
 */
const openNote = (name: string) =>
  `:root{--notes-default-expanded:true}.notes{display:block}.notes:not(.is-collapsed){max-height:none!important}.notes::before{content:${JSON.stringify(name)};display:block;padding-bottom:10px;font-size:var(--dict-size);line-height:1;opacity:0.7}.notes a{text-decoration:underline}`;

/** One side of a card as Anki would hand it to its page, and the sounds its buttons play, in order. */
export function templateSide(
  id: CardTemplateId,
  template: CardTemplate,
  fields: ReadonlyMap<string, string>,
  back: boolean,
  t: FaceContext['t'],
): { html: string; sounds: string[] } {
  const sounds: string[] = [];
  const html = fillTemplate(back ? template.back : template.front, fields, { isBack: back }).replace(
    /\[sound:([^\]]+)\]/g,
    (_, sound: string) => replayButton(back ? 'a' : 'q', sounds.push(sound) - 1),
  );
  const more = id === 'senren' ? openNote(t('study.edit.note')) : '';
  return { html: `<style>${template.css}${more}</style>${html}`, sounds };
}
