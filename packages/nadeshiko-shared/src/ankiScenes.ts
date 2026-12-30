import {
  canRead,
  FURIGANA,
  HAS_JAPANESE,
  HAS_KANJI,
  MARKED,
  withoutEntities,
  withoutExtras,
  wordIn,
} from './ankiCards';
import {
  type ImportedFile,
  type ImportedScene,
  MAX_FILE_NAME,
  MAX_OWN_FILE_BYTES,
  MAX_SENTENCE,
  OWN_FILES,
  textOf,
} from './studyImport';

/**
 * What a note has besides its word: the sentence it was made from, with its picture and its sound, and the word said
 * alone. Every deck keeps them in its own way, so the names of its fields say it first, then those of the files, and
 * then what there is in them.
 *
 * The browser reads the notes of a file, and the server the ones that the add-on sends. There, a text made on purpose to
 * take for ever would stop everybody: no pattern here goes over the same letters again and again.
 */

/** The size of a file by the name notes give it: 0 when it cannot be known, nothing when it is not there. */
export type SizeOf = (name: string) => number | undefined;

/** A field longer than this has several sentences: only the one with the word is wanted. */
const LONG_FIELD = 150;
/** A file on more notes than this is about none of them: a logo, a chime. */
export const MOST_NOTES = 20;

const FILES = {
  picture: {
    tag: /<img\b[^<>]*?\ssrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi,
    // Yomitan puts the drawings of its dictionaries among the definitions.
    name: /^(?!yomi(?:tan|chan)_dictionary)(?:[^.]+|.*\.(?:jpe?g|jfif|png|gif|webp|avif|bmp))$/i,
    // Less is an icon, and more is not worth the wait of making it smaller.
    fits: (size: number) => size >= 1_000 && size <= 4 * MAX_OWN_FILE_BYTES,
  },
  sound: {
    tag: /\[sound:([^\]\n]{1,300})\]|<(?:audio|source)\b[^<>]*?\ssrc\s*=\s*(?:"([^"]*)"|'([^']*)')/gi,
    name: /^(?:[^.]+|.*\.(?:mp3|m4a|aac|og[ga]|opus|spx|wav|flac|mp4|m4v|webm|3gp))$/i,
    fits: (size: number) => size <= MAX_OWN_FILE_BYTES,
  },
};
const REMOTE = /^(?:[a-z][a-z\d+.-]+:|\/\/)/i;
export const isPictureName = (name: string): boolean => FILES.picture.name.test(name);

/** Notes made here say so for good, with the word and how it is read, and whether they are heard. */
export const OUR_NOTE = /^nadeshiko:(\d+):([^:]+)(:listening)?/;
/** What we call in them the pictures and sounds of the reader's own. The rest in our notes is ours, and is here already. */
const OWN_NAME = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\.\w+$/;
/** The files of a note that are worth bringing. */
export const filesOfNote = (guid: string | undefined, sizeOf: SizeOf): SizeOf =>
  OUR_NOTE.test(guid ?? '') ? (name) => (OWN_NAME.test(name) ? sizeOf(name) : undefined) : sizeOf;

/** The files of one kind that a field names and that are there. */
function filesIn(html: string, kind: keyof typeof FILES, sizeOf: SizeOf): ImportedFile[] {
  const { tag, name: isOne, fits } = FILES[kind];
  return [...html.matchAll(tag)].flatMap((match): ImportedFile[] => {
    const written = withoutEntities(match.slice(1).find(Boolean) ?? '').trim();
    if (!written || REMOTE.test(written)) return [];
    let plain = written;
    try {
      plain = decodeURIComponent(written);
    } catch {
      // It has a % of its own.
    }
    for (const name of [written, plain].map((one) => one.normalize('NFC'))) {
      const size = isOne.test(name) && name.length <= MAX_FILE_NAME ? sizeOf(name) : undefined;
      if (size !== undefined) return size === 0 || fits(size) ? [[name, size]] : [];
    }
    return [];
  });
}

/** Whether notes name files and none of them came with them. */
export function isWithoutMedia(notes: ReadonlyArray<readonly string[]>, sizeOf: SizeOf): boolean {
  const html = notes.flat().join('\n');
  const named = (of: SizeOf) => filesIn(html, 'picture', of).length + filesIn(html, 'sound', of).length;
  return named(() => 0) > 0 && named((name) => (sizeOf(name) === undefined ? undefined : 0)) === 0;
}

/** Where one of the scenes begins that Kiku and Senren keep together in the note of a word. */
const GROUP = /<span\b[^<>]*?\s(?:data-group-id\b|class\s*=\s*["']?group\b)[^<>]*>/i;

/** What a field has of the first of its scenes, which is the one whose files are taken. */
function firstScene(html: string): string {
  const group = GROUP.exec(html);
  if (!group) return html;
  const before = html.slice(0, group.index);
  if (before.replace(/<[^<>]*>|\s/g, '')) return before;
  const rest = html.slice(group.index + group[0].length);
  let open = 1;
  for (const { 1: closes, index } of rest.matchAll(/<(\/?)span\b/gi)) {
    open += closes ? -1 : 1;
    if (open === 0) return rest.slice(0, index);
  }
  return rest;
}

/** What marks the word of a sentence while it is being read. */
const [BEGINS, ENDS] = ['\ue000', '\ue001'];

/** Without these tags and all that is between each and its end. */
function withoutInside(html: string, tag: string): string {
  const [opens, closes] = [new RegExp(`<${tag}\\b[^<>]*>`, 'gi'), new RegExp(`</${tag}\\s*>`, 'gi')];
  let [kept, from] = ['', 0];
  for (;;) {
    opens.lastIndex = from;
    const begins = opens.exec(html);
    closes.lastIndex = opens.lastIndex;
    // One that never ends hides nothing, nor do the ones after it.
    const ends = begins && closes.exec(html);
    if (!ends) return kept + html.slice(from);
    kept += html.slice(from, begins.index);
    from = closes.lastIndex;
  }
}

/** What is not read as part of a text. */
const HIDDEN = ['rp', 'rt', 'style', 'script'];

/** The lines of a field as they are read, without what is written over the words, and with the marks of its word. */
const markedLines = (html: string): string[] =>
  withoutEntities(
    HIDDEN.reduce(
      withoutInside,
      firstScene(html)
        .replace(MARKED, (_, marked, gap) => `${BEGINS}${marked ?? gap}${ENDS}`)
        .replace(/\{\{c\d+::((?:(?!::)[^{}])+)(?:::[^{}]*)?\}\}/g, '$1')
        .replace(/\[sound:[^\]\n]{0,300}\]/g, ''),
    )
      .replace(/<\/?(?:br|div|p|li|tr)\b[^<>]*>/gi, '\n')
      .replace(/<[^<>]*>/g, ''),
  )
    .replace(FURIGANA, '$1')
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

/** A line without the marks of its word. */
const unmarked = (line: string) => line.replace(BEGINS, '').replace(ENDS, '');
/** The lines of a field as they are read, without what is written over the words. */
export const linesOf = (html: string): string[] => markedLines(html).map(unmarked);

const NOT_JAPANESE = /[^\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー々]/gu;
const HAS_KANA = /[\p{Script=Hiragana}\p{Script=Katakana}]/u;
/** Not a translation that quotes a word. */
const isJapanese = (text: string) =>
  HAS_JAPANESE.test(text) && (text.match(/\p{Script=Latin}/gu)?.length ?? 0) <= text.replace(NOT_JAPANESE, '').length;
/** Whether a text can be in the reader's language: Chinese is written like Japanese, but without kana. */
export const isForeign = (text: string): boolean => !(HAS_KANA.test(text) && isJapanese(text));

/** Whether a line only says the word again, or how it is read, inside brackets or without them. */
export function isOnlyWord(line: string, word: string): boolean {
  const bare = withoutExtras(line.replace(/^[（(【]([^（(【】)）]+)[）)】]$/, '$1'));
  return bare === word || (bare.length <= 5 * word.length && canRead(word, bare));
}

type Sentence = Required<Pick<ImportedScene, 'sentence'>> & Pick<ImportedScene, 'marked'>;

/** The sentence in a field, whatever else is in it, and where its word is when that is marked. */
function sentenceIn(html: string, word: string): Sentence | undefined {
  const lines = markedLines(html).filter((line) => isJapanese(line) && !isOnlyWord(unmarked(line), word));
  const whole = lines.join(' ');
  const hasWord = (line: string) => line.includes(BEGINS) || (word !== '' && line.includes(word));
  const line = whole.length > LONG_FIELD ? (lines.find(hasWord) ?? lines[0] ?? '') : whole;
  const [from, to] = [line.indexOf(BEGINS), line.indexOf(ENDS) - 1];
  const bare = unmarked(line);
  const sentence = textOf(bare, MAX_SENTENCE);
  if (!sentence) return undefined;
  // Not when all of it is in bold, nor when it lost its beginning or the word on the way.
  const isMark = from >= 0 && from < to && to <= sentence.length && to - from < sentence.length;
  return isMark && bare.startsWith(sentence) ? { sentence, marked: [from, to] } : { sentence };
}

/** What the names of fields say, in small letters and with nothing between their words. */
export const ABOUT = {
  sentence:
    /sentence|^sent(?!iment)|context|phrase|example|^line|frase|ora[cç]|ejemplo|exemplo|kalimat|例文|文脈|^文$|例句|句子/,
  reading: /furigana|kana|reading|yomi|romaji|ruby|cloze|読み|よみ|ふりがな/,
  onlyKana: /kana$|romaji|cloze/,
  translation: /trans(?!cri)|english|eng$|sentenceen$|meaning|spanish|español|tradu|terjemah|訳|譯|译/,
  definition:
    /defin|gloss|dictionar|meaning|monolingual|note|hint|misc|info|source|tag|freq|extra|signific|意味|語釈|辞|释义|釋義/,
  sound: /audio|sound|voice|音声|発音|发音|發音|[aá]udio|son(?:ido|s?)$|suara/,
  picture: /pict|image|img|screenshot|snapshot|photo|imagen|imagem|foto|gambar|画像|写真|絵|图|圖/,
  drawing: /stroke|diagram|pitch|accent|graph|書き順|筆順/,
  word: /word|vocab|term|target|expression|単語|語彙|单词|單詞|palabra|palavra|kosakata/,
};
type About = keyof typeof ABOUT;
export const plainName = (name: string): string =>
  name
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '');

type Whose = 'sentence' | 'word';
/** Where the usual tools take the sound of a word from, and the moment of a show that those for sentences write. */
const WORD_SOUND = /^yomi(?:tan|chan)_audio|jpod|forvo|(?:^|_)(?:nhk|vocab)|shinmeikai|daijisen|tofugu|wanikani/i;
const SENTENCE_SOUND = /\d{1,2}[.:hm]\d{2}[.:ms]\d{2}|sentence/i;

/** Whose sound a file is, by its name: the word's when it says that, or how it is read, and nothing else. */
function whoseFile(name: string, word: string): Whose | null {
  if (WORD_SOUND.test(name)) return 'word';
  const japanese = name.normalize('NFKC').replace(NOT_JAPANESE, '');
  const rest = word ? japanese.replaceAll(word, '') : japanese;
  if (japanese && (!rest || canRead(word, rest))) return 'word';
  return SENTENCE_SOUND.test(name) ? 'sentence' : null;
}

/** Which sound is the sentence's and which the word's. */
function tellApart(
  sounds: ReadonlyArray<{ file: ImportedFile; whose: Whose | null }>,
  hasSentence: boolean,
): Pick<ImportedScene, 'sound' | 'wordSound'> {
  const named = (one: Whose) => sounds.find(({ whose }) => whose === one)?.file;
  const [first, second] = sounds.filter(({ whose }) => whose === null).map(({ file }) => file);
  let [sound, wordSound] = [named('sentence'), named('word')];
  if (!sound && !wordSound && hasSentence && first && second) {
    // Cards say the word first and then its sentence, which takes longer.
    [wordSound, sound] = first[1] > second[1] * 1.2 ? [second, first] : [first, second];
  } else if (!sound && hasSentence) sound = first;
  else wordSound ??= first;
  return { ...(sound && { sound }), ...(wordSound && { wordSound }) };
}

/** What does not change of a word in a sentence. */
const stemOf = (word: string) => (HAS_KANJI.test(word) && word.replace(/\p{Script=Hiragana}+$/u, '')) || word;

/** The first thing that one of these places gives. The rest are not read. */
function firstOf<T>(places: readonly number[], look: (at: number) => T): T | undefined {
  for (const at of places) {
    const found = look(at);
    if (found) return found;
  }
}

export interface NotesOfKind {
  fields: readonly string[];
  /** The fields of some of its notes. */
  samples: ReadonlyArray<readonly string[]>;
}

/** To look for fields by what their names say. */
function namesOf(fields: readonly string[]) {
  const names = fields.map(plainName);
  const says = (at: number, ...about: About[]) => about.some((one) => ABOUT[one].test(names[at] ?? ''));
  const where = (is: (at: number) => boolean) => names.map((_, at) => at).filter(is);
  return { names, says, where };
}

/** The fields that have a sentence with the word, which is in the field number `wordAt`. */
export function sentenceFields({ fields, samples }: NotesOfKind, wordAt: number): number[] {
  const { says, where } = namesOf(fields);
  /** In how many of the notes a field has a sentence with its word. */
  const shareOf = (at: number, isGood: (found: Sentence, word: string) => boolean) => {
    const filled = samples.flatMap((values) => {
      const { word } = wordIn(values[wordAt] ?? '');
      const found = sentenceIn(values[at] ?? '', word);
      // Some notes may have nothing but their word where others have a sentence too.
      return found || (at !== wordAt && values[at]?.trim()) ? [{ word, found }] : [];
    });
    const good = filled.filter(
      ({ word, found }) =>
        found && found.sentence.replace(NOT_JAPANESE, '').length > word.length + 2 && isGood(found, word),
    );
    return good.length / Math.max(1, filled.length);
  };
  const isText = (at: number) => !says(at, 'sound', 'picture', 'translation');
  // On cards that are a sentence with its word marked, both are in the same field.
  const marked = shareOf(wordAt, (found) => found.marked !== undefined) >= 0.5 ? [wordAt] : [];
  const named = where((at) => isText(at) && says(at, 'sentence') && !says(at, 'reading'));
  const withReadings = where(
    (at) => isText(at) && says(at, 'sentence') && says(at, 'reading') && !says(at, 'onlyKana'),
  );
  const sentences = [...marked, ...named, ...withReadings];
  if (sentences.length > 0) return sentences;
  const hasStem = ({ sentence }: Sentence, word: string) =>
    sentence.length <= LONG_FIELD && sentence.includes(stemOf(word));
  // It can be under the word too.
  return where((at) => isText(at) && !says(at, 'definition', 'reading'))
    .map((at) => ({ at, share: shareOf(at, hasStem) }))
    .filter(({ share }) => share >= 0.6)
    .sort((a, b) => b.share - a.share)
    .slice(0, 1)
    .map(({ at }) => at);
}

/** The fields with what that sentence says in another language. Without one that is said to be of the sentence, any
 * translation is. */
export function translationFields(fields: readonly string[]): number[] {
  const { names, says, where } = namesOf(fields);
  const translations = where((at) => !says(at, 'sound', 'picture') && says(at, 'translation'));
  const ofSentence = translations.filter((at) => says(at, 'sentence'));
  return ofSentence.length > 0
    ? ofSentence
    : translations.filter((at) => /^(?:trans|tradu|terjemah|[訳譯译翻])/.test(names[at] ?? ''));
}

/** Reads what the notes of a kind have besides the word, which is in the field number `wordAt`, and what it means, which is
 * in the one `meaningAt`. */
export function sceneReader(
  kind: NotesOfKind,
  wordAt: number,
  meaningAt = -1,
): (values: readonly string[], word: string, sizeOf: SizeOf) => ImportedScene | undefined {
  const { names, says, where } = namesOf(kind.fields);
  const sentences = sentenceFields(kind, wordAt);
  const translations = translationFields(kind.fields).filter((at) => at !== meaningAt);
  const pictures = [
    ...where((at) => says(at, 'picture') && !says(at, 'definition')),
    ...sentences,
    ...where((at) => !says(at, 'definition')),
    ...where(() => true),
  ].filter((at) => !says(at, 'drawing'));

  const sentenceNames = sentences.map((at) => names[at]);
  const whoseField = names.map((name, at): Whose | null => {
    if (!says(at, 'sound')) return null;
    const about = name.replace(ABOUT.sound, '');
    if (sentenceNames.includes(about) || ABOUT.sentence.test(about)) return 'sentence';
    return about === names[wordAt] || ABOUT.word.test(about) ? 'word' : null;
  });

  return (values, word, sizeOf) => {
    const found = firstOf(sentences, (at) => sentenceIn(values[at] ?? '', word));
    const picture = firstOf(pictures, (at) => filesIn(values[at] ?? '', 'picture', sizeOf)[0]);
    const sounds = values.flatMap((value, at) =>
      filesIn(value, 'sound', sizeOf).map((file) => ({
        file,
        whose: whoseField[at] ?? whoseFile(file[0], word),
      })),
    );
    const own: ImportedScene = { ...(picture && { picture }), ...tellApart(sounds, Boolean(found)) };
    // A sentence alone is less than any scene of ours.
    if (!own.picture && !own.sound) return own.wordSound && own;
    const translation = firstOf(found ? translations : [], (at) => {
      const text = textOf(linesOf(values[at] ?? '').join(' '), MAX_SENTENCE);
      return text && isForeign(text) ? text : undefined;
    });
    return { ...found, ...(translation && { translation }), ...own };
  };
}

/** The same scenes without the files that are on so many notes that they are about none of them. */
export function withoutCommon(scenes: ReadonlyArray<ImportedScene | undefined>): Array<ImportedScene | undefined> {
  const uses = new Map<string, number>();
  const filesOf = (scene?: ImportedScene) => new Set(OWN_FILES.flatMap((file) => scene?.[file]?.[0] ?? []));
  for (const name of scenes.flatMap((scene) => [...filesOf(scene)])) uses.set(name, (uses.get(name) ?? 0) + 1);
  return scenes.map((scene) => {
    if (!scene) return undefined;
    const kept = { ...scene };
    for (const file of OWN_FILES) if ((uses.get(scene[file]?.[0] ?? '') ?? 0) > MOST_NOTES) delete kept[file];
    return OWN_FILES.some((file) => kept[file]) ? kept : undefined;
  });
}
