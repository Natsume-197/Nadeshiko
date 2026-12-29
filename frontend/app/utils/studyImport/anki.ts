import {
  type AnkiAnswer,
  type AnkiPlace,
  canRead,
  type FieldWord,
  firstWord,
  HAS_JAPANESE,
  HAS_KANJI,
  isPractice,
  isWord,
  NEW,
  readingsIn,
  REVIEW,
  studiedOf,
  SUSPENDED,
  wordIn,
  wordOf,
} from '@brigadasos/nadeshiko-shared/ankiCards';
import {
  filesOfNote,
  OUR_NOTE,
  sceneReader,
  type SizeOf,
  withoutCommon,
} from '@brigadasos/nadeshiko-shared/ankiScenes';
import { meaningField, meaningIn, textsReader } from '@brigadasos/nadeshiko-shared/ankiTexts';
import type { ImportedCard, ImportedScene, ImportedSettings } from '@brigadasos/nadeshiko-shared/studyImport';
import { DECK_NAME_LENGTH } from '@brigadasos/nadeshiko-shared/studyApi';
import { dictionaryNumber, finish, leave, MAX_WORD, type ReadCards, textOf } from '~/utils/studyImport/cards';

/** What Anki keeps, turned into study cards. The same for a file and for the Anki open on this computer. */

export interface NoteKind {
  id: string;
  name: string;
  fields: string[];
  /** The front of each of its cards. */
  fronts: string[];
  /** The fields of some of its notes. */
  samples: string[][];
}

export interface AnkiDeck {
  id: string;
  /** With `::` between a deck and the ones inside it. */
  name: string;
  /** Its notes by kind, and how many of those were never studied. */
  kinds: Array<{ kind: string; notes: number; fresh: number }>;
}

/** A field of a kind of note, and some of what there is in it. */
export interface FieldChoice {
  name: string;
  examples: string[];
}

/** A kind of note, for the reader to say where the word is, and what it means. */
export interface KindChoice {
  id: string;
  name: string;
  /** The fields with words in Japanese. */
  fields: FieldChoice[];
  /** The field that most likely has the word; null when none looks like it. */
  guess: string | null;
  /** The fields with something as short as what a word means. */
  texts: FieldChoice[];
  /** The field that most likely says it; null when none looks like it. */
  meaning: string | null;
}

export interface AnkiOverview {
  decks: AnkiDeck[];
  kinds: KindChoice[];
  /** A file saved without its history: nothing in it was ever answered. */
  noHistory: boolean;
  /** One saved without its pictures and sounds, though its cards name them. */
  noMedia: boolean;
}

export interface AnkiChoice {
  decks: string[];
  /** The field with the word by kind of note. Notes of any other kind stay behind. */
  fields: Record<string, string>;
  /** The field that says what it means by kind of note. In the others our dictionary does. */
  meanings: Record<string, string>;
  /** Brings the words that were never studied too. */
  fresh: boolean;
}

/** For who has not chosen anything. */
export const NOTHING: AnkiChoice = { decks: [], fields: {}, meanings: {}, fresh: false };

/** A card with its note, as Anki keeps them. */
export interface AnkiRow extends AnkiPlace {
  card: number;
  note: number;
  kind: string;
  /** The name of its deck, whichever filtered one has it now. */
  deck?: string;
  /** Names our own notes for good. */
  guid?: string;
  /** In the order of the kind's fields. */
  values: readonly string[];
  ord: number;
}

/** The usual names of the field with the word. */
const WORD_FIELDS = [
  'Expression',
  'Word',
  'Vocab',
  'VocabKanji',
  'Vocabulary-Kanji',
  'TargetWord',
  'Term',
  'Key',
  'Front',
  'Kanji',
  'Japanese',
  '単語',
];
const EXAMPLES = 5;
const MEANING_EXAMPLES = 3;

/** What one field has in the notes that were looked at. */
interface Column {
  name: string;
  words: FieldWord[];
  /** How many of its texts are a word and nothing else, each once, and how many have one at all: 0 to 1. */
  alone: number;
  inside: number;
}

function columnOf(name: string, values: readonly string[]): Column {
  const texts = values.filter((value) => value.trim());
  const words = texts.map(wordIn).filter(isWord);
  const alone = new Set(
    texts
      .map(firstWord)
      .filter(isWord)
      .map(({ word }) => word),
  );
  const all = Math.max(1, texts.length);
  return { name, words, alone: alone.size / all, inside: words.length / all };
}

const hasKanji = ({ words }: Column) => words.some(({ word }) => HAS_KANJI.test(word));

/** The column with the word: by its name, or by what it has. Between a word and its reading, the one with kanji. */
function wordColumn(columns: readonly Column[]): Column | undefined {
  // A deck of kanji, with one on nearly every card, has no words.
  const wordy = columns.filter(({ words }) => words.filter(({ word }) => word.length > 1).length >= words.length / 5);
  const best = (share: 'alone' | 'inside') =>
    wordy
      .filter((column) => column[share] >= 0.3)
      .sort((a, b) => Number(hasKanji(b)) - Number(hasKanji(a)) || b[share] - a[share])[0];
  const named = WORD_FIELDS.map((name) => wordy.find((column) => column.name === name && column.alone >= 0.5));
  return named.find(Boolean) ?? best('alone') ?? best('inside');
}

/** What the fields of a kind of note have, seen in some of its notes. */
export function describeKind(kind: NoteKind): KindChoice {
  const { id, name, fields, samples } = kind;
  const columns = fields
    .map((field, at) =>
      columnOf(
        field,
        samples.map((values) => values[at] ?? ''),
      ),
    )
    .filter(({ words }) => words.length > 0);
  const written = ({ word, reading }: FieldWord) => (reading ? `${word} (${reading})` : word);
  const guess = wordColumn(columns)?.name ?? null;
  const wordAt = guess === null ? -1 : fields.indexOf(guess);
  const meanings = fields.map((field, at) => ({
    name: field,
    examples: [
      ...new Set(samples.flatMap((values) => meaningIn(values[at] ?? '', wordIn(values[wordAt] ?? '').word) ?? [])),
    ].slice(0, MEANING_EXAMPLES),
  }));
  return {
    id,
    name,
    fields: columns.map((column) => ({
      name: column.name,
      examples: [...new Set(column.words.map(written))].slice(0, EXAMPLES),
    })),
    guess,
    texts: meanings.filter(({ examples }) => examples.length > 0),
    // What our own notes say is what our dictionary does.
    meaning: (wordAt >= 0 && !isOurs(kind) && fields[meaningField(kind, wordAt)]) || null,
  };
}

/** Which field says how the word of another one is read, or -1. */
function readingField({ fields, samples }: NoteKind, wordAt: number): number {
  const words = samples
    .map((values) => ({ values, word: wordIn(values[wordAt] ?? '').word }))
    .filter(({ word }) => HAS_KANJI.test(word));
  let best = -1;
  let most = words.length / 2;
  fields.forEach((_, at) => {
    if (at === wordAt) return;
    const right = words.filter(({ values, word }) => readingsIn(values[at]).some((one) => canRead(word, one))).length;
    if (right > most) {
      best = at;
      most = right;
    }
  });
  return best;
}

/** Whether the front of a card shows a field, whatever filter it goes through. */
function shows(front: string | undefined, field: string): boolean {
  return [...(front ?? '').matchAll(/\{\{([^{}#^/][^{}]*)\}\}/g)].some(
    (match) => match[1]?.split(':').at(-1)?.trim() === field,
  );
}

/** Not in anybody else's: a deck of sentences to hear is no reason to have no card that is read. */
const isOurs = ({ name }: NoteKind) => name.startsWith('Nadeshiko');
/** Decks made by Jiten keep the number of the word in a comment. */
const JITEN_NOTE = /<!--\s*jiten:(\d+):\d+\s*-->/i;

/** With more decks than these the cards go in only one. */
const MOST_DECKS = 20;
/** The deck that has all the others that one is in. */
const topDeck = (name: string | undefined) => textOf(name?.split('::')[0], DECK_NAME_LENGTH);

interface ChosenCard {
  row: AnkiRow;
  rank: number;
  word: string;
  reading?: string;
  wordId?: number;
  byEar: boolean;
  own?: ImportedScene;
  texts: Pick<ImportedCard, 'meaning' | 'note'>;
}

/**
 * Takes the cards of the chosen decks one by one, without keeping their texts, and leaves one for each note: the one
 * the reader has studied, and rather the one that shows the word. `sizeOf` knows their pictures and sounds.
 */
export function ankiCards(kinds: readonly NoteKind[], choice: AnkiChoice, sizeOf: SizeOf) {
  const left: ReadCards['left'] = {};
  const chosen = new Map<number, ChosenCard>();
  const places = new Map(
    kinds.flatMap((kind) => {
      const field = choice.fields[kind.id];
      const wordAt = field === undefined ? -1 : kind.fields.indexOf(field);
      if (field === undefined || wordAt < 0) return [];
      const showsWord = kind.fronts.map((front) => shows(front, field));
      const earAt = isOurs(kind) ? kind.fields.indexOf('IsAudioCard') : -1;
      const meaningAt = kind.fields.indexOf(choice.meanings[kind.id] ?? '');
      const sceneOf = sceneReader(kind, wordAt, meaningAt);
      const textsOf = textsReader(kind.fields, meaningAt);
      return [[kind.id, { wordAt, readingAt: readingField(kind, wordAt), earAt, showsWord, sceneOf, textsOf }]];
    }),
  );

  return {
    add(card: AnkiRow): void {
      const place = places.get(card.kind);
      if (!place) return;
      const rank = (card.type === NEW ? 0 : 2) + (place.showsWord[card.ord] ? 1 : 0);
      const other = chosen.get(card.note);
      // Two studied cards of one word: only one history can come.
      if (other && other.rank >= 2 && rank >= 2) leave(left, 'otherCards');
      if (other && (other.rank > rank || (other.rank === rank && other.row.ord < card.ord))) return;

      const { values, ...row } = card;
      const { word, reading } = wordOf(values[place.wordAt] ?? '', values[place.readingAt]);
      const ours = OUR_NOTE.exec(card.guid ?? '');
      const numbered = ours ?? JITEN_NOTE.exec(values.join(' '));
      chosen.set(card.note, {
        row: { ...row, values: [] },
        rank,
        word: textOf(word, MAX_WORD) ?? '',
        reading: ours?.[2] ?? reading,
        wordId: dictionaryNumber(Number(numbered?.[1])),
        // Without a sound it asks with the word, but it is still the one that is heard.
        byEar: Boolean(ours?.[3] || values[place.earAt]),
        own: place.sceneOf(values, word, filesOfNote(card.guid, sizeOf)),
        texts: place.textsOf(values, word, card.guid),
      });
    },

    /** The cards whose history is needed. */
    ids: (): number[] => [...chosen.values()].map(({ row }) => row.card),

    /** One whose day is surely its own: reviewed, not set aside and not lent to a filtered deck. */
    dated: (): AnkiRow | undefined =>
      [...chosen.values()].find(({ row }) => row.type === REVIEW && row.queue === REVIEW && row.due > 0)?.row,

    /** `dayAt` says when a day of the collection comes, if that can be known. */
    read(
      logOf: (card: number) => readonly AnkiAnswer[],
      dayAt: (day: number) => number | undefined,
      settings: ImportedSettings | null,
    ): ReadCards {
      const studied: ImportedCard[] = [];
      const fresh: Array<{ position: number; card: ImportedCard }> = [];
      const all = [...chosen.values()];
      const owns = withoutCommon(all.map(({ own }) => own));
      const areFew = new Set(all.map(({ row }) => topDeck(row.deck))).size <= MOST_DECKS;
      for (const [at, { row, word, reading, wordId, byEar, texts }] of all.entries()) {
        if (row.type === NEW && !choice.fresh) continue;
        if (row.type === NEW && row.queue === SUSPENDED) {
          leave(left, 'pausedNew');
          continue;
        }
        if (!HAS_JAPANESE.test(word)) {
          leave(left, 'noWord');
          continue;
        }
        const log = logOf(row.card);
        leave(left, 'practice', log.filter(isPractice).length);
        const own = owns[at];
        const deck = areFew ? topDeck(row.deck) : undefined;
        const card = {
          ...{ word, reading, wordId, ...texts, ...studiedOf(row, log, dayAt) },
          ...(byEar ? { byEar } : {}),
          ...(own ? { own } : {}),
          ...(deck ? { deck } : {}),
        };
        if (row.type === NEW) fresh.push({ position: row.due, card });
        else studied.push(card);
      }
      // New words keep the order they had in the deck.
      fresh.sort((a, b) => a.position - b.position);
      return finish([...studied, ...fresh.map(({ card }) => card)], left, settings);
    },
  };
}

/** The decks that have notes, by name, from how many of each kind there are in each. */
export function decksWith(
  groups: ReadonlyArray<{ deck: string; kind: string; notes: number; fresh: number }>,
  nameOf: (deck: string) => string,
): AnkiDeck[] {
  const decks = new Map<string, AnkiDeck>();
  for (const { deck: id, ...kind } of groups) {
    const deck = decks.get(id) ?? { id, name: nameOf(id), kinds: [] };
    deck.kinds.push(kind);
    decks.set(id, deck);
  }
  return [...decks.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** Some of the numbers of a list, spread all over it. */
export function spread(ids: readonly number[], count: number): number[] {
  const step = Math.max(1, ids.length / count);
  return Array.from({ length: Math.min(count, ids.length) }, (_, index) => ids[Math.floor(index * step)] as number);
}
/** Notes of each kind that are looked at before choosing. */
export const SAMPLES = 60;

/** The chosen deck with most words studied, whose settings speak for the reader. */
export function mainDeck({ decks }: AnkiOverview, choice: AnkiChoice): AnkiDeck | undefined {
  const studied = ({ kinds }: AnkiDeck) =>
    kinds.reduce((sum, { kind, notes, fresh }) => sum + (choice.fields[kind] === undefined ? 0 : notes - fresh), 0);
  return decks.filter(({ id }) => choice.decks.includes(id)).sort((a, b) => studied(b) - studied(a))[0];
}
