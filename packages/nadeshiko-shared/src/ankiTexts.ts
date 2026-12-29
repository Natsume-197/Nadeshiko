import { firstWord, isWord, wordIn } from './ankiCards';
import {
  ABOUT,
  isForeign,
  isOnlyWord,
  linesOf,
  type NotesOfKind,
  OUR_NOTE,
  plainName,
  sentenceFields,
  translationFields,
} from './ankiScenes';
import { MAX_NOTE, textOf } from './studyImport';

/**
 * What a deck says of its words: what each one means, and what somebody noted about it. It was written for that deck,
 * often in a language that our dictionary does not have, so on its cards it goes before ours.
 *
 * As with the scenes, the browser reads the notes of a file and the server those that the add-on sends.
 */

/** Longer than this it is all that a dictionary says, and we have one. */
export const LONGEST_MEANING = 200;

/** The kind of a word and the name of its dictionary, which Yomitan writes before each definition. */
const YOMITAN_LABEL = /<i>\([^<>]{0,200}\)<\/i>/g;
const HAS_LETTER = /\p{L}/u;

/** The lines of a field as Anki shows them: where only what is written goes on in another line, the text does not. */
const shownLines = (html: string): string[] => linesOf(html.replace(/[\r\n]+/g, ' '));

/** What a field says that a word means, unless it is too long to be only that. */
export function meaningIn(html: string, word: string): string | undefined {
  const lines = shownLines(html.replace(YOMITAN_LABEL, '')).filter(
    (line) => HAS_LETTER.test(line) && !isOnlyWord(line, word),
  );
  // What a list has one under another is one thing after another in a line.
  const text = lines.map((line, at) => (at < lines.length - 1 ? line.replace(/[;,.、；，。]$/, '') : line)).join('; ');
  return text.length <= LONGEST_MEANING ? textOf(text, LONGEST_MEANING) : undefined;
}

/** Names of the field with what the word means, the clearest first. `ofWord` is of a word even on a card that asks with a
 * sentence. The names in other languages say nothing, and then what there is in the field does. */
const MEANS: ReadonlyArray<{ says: RegExp; ofWord?: boolean }> = [
  { says: /meaning|signific|^arti(?:nya)?$|makna|意味|意思|含[义義]|[释釋词詞][义義]/ },
  { says: /defin|gloss|def$|語釈|定[义義]/, ofWord: true },
  { says: /trans(?!cri)|tradu|terjemah|[訳譯译翻]/ },
  {
    says: /english$|eng$|^en$|ingl[eéê]s$|英[語语文]$|spanish$|espa[nñ]ol$|portugu[eê]se?$|indonesian?$|chinese$|中文$/,
  },
];
/** What a field is about when it is not about what its word means, whatever else its name says. */
const ABOUT_ANOTHER =
  /mnemo|note|remark|comment|hint|misc|info|source|tag|freq|rank|extra|monolingual|type$|pos$|class|partofspeech|level|jlpt|index|id$|link|url|title/;
const ABOUT_KANJI = /kanji|漢字|汉字/;
/** A whole sentence, and not what a word means. */
const IS_SENTENCE = /^["'“‘«¿¡(]*\p{Lu}.*\s.*[.!?…]["'”’»)]*$/u;

/** Which field says what the word of another one means, or -1. Its name says it first, and then what there is in it. */
export function meaningField(kind: NotesOfKind, wordAt: number): number {
  const { fields, samples } = kind;
  const names = fields.map(plainName);
  const says = (at: number, what: RegExp) => what.test(names[at] ?? '');
  const words = samples.map((values) => wordIn(values[wordAt] ?? '').word);
  // On a card that asks with a sentence, what is not said to be of the word is of the sentence.
  const asksWithWord = samples.filter((values) => isWord(firstWord(values[wordAt] ?? ''))).length * 2 > samples.length;

  /** What a field says that the words mean, when that is what it says on most notes. */
  const textsAt = (at: number): string[] => {
    const filled = samples.flatMap((values, n) => {
      const word = words[n] ?? '';
      const html = values[at] ?? '';
      return shownLines(html).some((line) => !isOnlyWord(line, word)) ? [meaningIn(html, word)] : [];
    });
    const texts = filled.flatMap((text) => text ?? []);
    return texts.length * 2 > filled.length ? texts : [];
  };
  const mostly = (texts: readonly string[], is: (text: string) => boolean) =>
    texts.filter(is).length * 2 > texts.length;
  const areSentences = (texts: readonly string[]) => mostly(texts, (text) => IS_SENTENCE.test(text));
  /** The field that says it on most notes. Of two that say it on as many, the first one. */
  const fullest = (places: readonly number[], isMeaning: (texts: readonly string[]) => boolean) =>
    places
      .map((at) => ({ at, texts: textsAt(at) }))
      .filter(({ texts }) => texts.length > 0 && isMeaning(texts))
      .sort((a, b) => b.texts.length - a.texts.length)[0]?.at;

  const ofSentence = sentenceFields(kind, wordAt).length > 0 ? translationFields(fields) : [];
  const isAnother = (at: number) =>
    ofSentence.includes(at) ||
    says(at, ABOUT_ANOTHER) ||
    (['sentence', 'sound', 'picture', 'drawing'] as const).some((about) => says(at, ABOUT[about])) ||
    (says(at, ABOUT_KANJI) && !says(wordAt, ABOUT_KANJI));
  const places = fields.map((_, at) => at).filter((at) => at !== wordAt && !isAnother(at));
  for (const saysWord of [true, false]) {
    for (const { says: means, ofWord } of MEANS) {
      const isSure = saysWord || ofWord === true;
      if (!isSure && !asksWithWord) continue;
      const named = places.filter((at) => says(at, means) && says(at, ABOUT.word) === saysWord);
      const found = fullest(named, (texts) => isSure || !areSentences(texts));
      if (found !== undefined) return found;
    }
  }
  if (!asksWithWord) return -1;
  // Of a card with two sides, one has the word and the other what it means. What many notes have is about none of them.
  const unnamed = places.filter((at) => !says(at, ABOUT.reading) && !says(at, ABOUT.definition));
  const canBeMeaning = (texts: readonly string[]) =>
    new Set(texts).size * 2 > texts.length &&
    mostly(texts, (text) => isForeign(text) && !text.includes('://')) &&
    !areSentences(texts);
  return fullest(unnamed, canBeMeaning) ?? -1;
}

/** Names of the fields with what somebody noted about a word. */
const NOTES =
  /^(?:word|vocab(?:ulary)?|my|user|personal|extra|additional|other|usage)?(?:notes?|remarks?|comments?)$|^notas?$|^anota[cç]|^coment[aá]rio|^catatan$|^(?:メモ|ノート|備考|注[釈記]?|笔记|筆記|备注|備註)$|mnemo/;

const LINK_TAG = /<a\s[^<>]*>|<\/a\s*>/gi;
const ITS_ADDRESS = /\shref\s*=\s*(?:"(https?:[^"]*)"|'(https?:[^']*)')/i;

/** With the address of each link after what it says: without it, "see this video" says nothing. */
function withAddresses(html: string): string {
  let address = '';
  let from = 0;
  return html.replace(LINK_TAG, (tag, at: number) => {
    const [goesTo, says] = [address, html.slice(from, at)];
    address = ITS_ADDRESS.exec(tag)?.slice(1).find(Boolean) ?? '';
    from = at + tag.length;
    const isLink = goesTo !== '' && tag.startsWith('</') && says.replace(/<[^<>]*>/g, '').trim() !== '';
    return isLink && !says.includes('://') ? `${tag} (${goesTo})` : tag;
  });
}

/** Reads what the notes of a kind say of their word. Without the field `meaningAt`, only what was noted about it. */
export function textsReader(
  fields: readonly string[],
  meaningAt: number,
): (values: readonly string[], word: string, guid?: string) => { meaning?: string; note?: string } {
  const notesAt = fields.flatMap((name, at) => (at !== meaningAt && NOTES.test(plainName(name)) ? [at] : []));
  return (values, word, guid = '') => {
    // In a note made here it is our dictionary that says it.
    const meaning = OUR_NOTE.test(guid) ? undefined : meaningIn(values[meaningAt] ?? '', word);
    const note = textOf(notesAt.flatMap((at) => shownLines(withAddresses(values[at] ?? ''))).join('\n'), MAX_NOTE);
    return { ...(meaning && { meaning }), ...(note && { note }) };
  };
}
