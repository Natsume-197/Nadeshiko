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
import type { AnkiNoteType } from '@brigadasos/nadeshiko-shared/ankiTemplate';
import type {
  ImportedCard,
  ImportedLook,
  ImportedScene,
  ImportedSettings,
} from '@brigadasos/nadeshiko-shared/studyImport';
import { isNoteNumber } from '@brigadasos/nadeshiko-shared/study';
import { DECK_NAME_LENGTH } from '@brigadasos/nadeshiko-shared/studyApi';
import { dictionaryNumber, finish, leave, MAX_WORD, type ReadCards, textOf } from '~/utils/studyImport/cards';

/** What Anki keeps, turned into study cards. The same for a file and for the Anki open on this computer. */

export interface NoteKind {
  id: string;
  name: string;
  fields: string[];
  /** All that its cards share. */
  type: AnkiNoteType;
  /** The fields of some of its notes. */
  samples: string[][];
}

export interface AnkiDeck {
  id: string;
  /** With `::` between a deck and the ones inside it. */
  name: string;
  /** What there is of each kind of note, and how much of it was never studied: a note can have several cards. */
  kinds: Array<{ kind: string; notes: number; fresh: number; cards: number; freshCards: number }>;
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
  /** Every card comes, and looks as it does there. Otherwise only one of each word does, and looks as ours. */
  asInAnki?: boolean;
  /** The field with the word by kind of note. Notes of any other kind are of no word: without their look, they stay. */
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

type Placed = Omit<AnkiRow, 'values'>;

interface ChosenCard {
  row: Placed;
  rank: number;
  word: string;
  reading?: string;
  wordId?: number;
  byEar: boolean;
  own?: ImportedScene;
  texts: Pick<ImportedCard, 'meaning' | 'note'>;
}

/** What a card says of its word. */
const wordCard = ({ word, reading, wordId, byEar, own, texts }: ChosenCard) => ({
  ...{ word, reading, wordId, ...texts },
  ...(byEar ? { byEar } : {}),
  ...(own ? { own } : {}),
});

/** The most cards that a note can have here. */
const MOST_OF_NOTE = 9_999;

/**
 * Takes the cards of the chosen decks one by one, without keeping their texts, and finds the one of each note that is of
 * its word: the one the reader has studied, and rather the one that shows the word. `sizeOf` knows their pictures and
 * sounds. The others stay behind, but for the ones of a kind of note that `typeOf` has a place for: those go on looking as
 * they do there, whatever they ask for.
 */
export function ankiCards(
  kinds: readonly NoteKind[],
  choice: AnkiChoice,
  sizeOf: SizeOf,
  typeOf: (kind: string) => number | undefined = () => undefined,
) {
  const left: ReadCards['left'] = {};
  const chosen = new Map<number, ChosenCard>();
  const others: Placed[] = [];
  const rows = () => [...[...chosen.values()].map(({ row }) => row), ...others];
  const lookOf = ({ kind, note, ord, deck }: Placed): ImportedLook | undefined => {
    const type = typeOf(kind);
    return type !== undefined && isNoteNumber(note) && ord < MOST_OF_NOTE ? { type, note, ord, deck } : undefined;
  };
  const places = new Map(
    kinds.flatMap((kind) => {
      const field = choice.fields[kind.id];
      const wordAt = field === undefined ? -1 : kind.fields.indexOf(field);
      if (field === undefined || wordAt < 0) return [];
      const showsWord = kind.type.cards.map((card) => shows(card?.front, field));
      const earAt = isOurs(kind) ? kind.fields.indexOf('IsAudioCard') : -1;
      const meaningAt = kind.fields.indexOf(choice.meanings[kind.id] ?? '');
      const sceneOf = sceneReader(kind, wordAt, meaningAt);
      const textsOf = textsReader(kind.fields, meaningAt);
      return [[kind.id, { wordAt, readingAt: readingField(kind, wordAt), earAt, showsWord, sceneOf, textsOf }]];
    }),
  );

  return {
    add(card: AnkiRow): void {
      const { values, ...row } = card;
      const hasLook = lookOf(row) !== undefined;
      const place = places.get(card.kind);
      if (!place) {
        if (hasLook) others.push(row);
        return;
      }
      const rank = (card.type === NEW ? 0 : 2) + (place.showsWord[card.ord] ? 1 : 0);
      const other = chosen.get(card.note);
      if (other) {
        const isBehind = other.rank > rank || (other.rank === rank && other.row.ord < card.ord);
        if (hasLook) others.push(isBehind ? row : other.row);
        // Two studied cards of one word: only one history can come.
        else if (other.rank >= 2 && rank >= 2) leave(left, 'otherCards');
        if (isBehind) return;
      }

      const { word, reading } = wordOf(values[place.wordAt] ?? '', values[place.readingAt]);
      const ours = OUR_NOTE.exec(card.guid ?? '');
      const numbered = ours ?? JITEN_NOTE.exec(values.join(' '));
      chosen.set(card.note, {
        row,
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
    ids: (): number[] => rows().map((row) => row.card),

    /** One whose day is surely its own: reviewed, not set aside and not lent to a filtered deck. */
    dated: (): Placed | undefined => rows().find((row) => row.type === REVIEW && row.queue === REVIEW && row.due > 0),

    /** `dayAt` says when a day of the collection comes, if that can be known. */
    read(
      logOf: (card: number) => readonly AnkiAnswer[],
      dayAt: (day: number) => number | undefined,
      settings: ImportedSettings | null,
    ): ReadCards {
      const studied: ImportedCard[] = [];
      const fresh: Array<Pick<Placed, 'due' | 'ord'> & { card: ImportedCard }> = [];
      const words = [...chosen.values()];
      const owns = withoutCommon(words.map(({ own }) => own));
      const all: Array<{ row: Placed; ofWord?: ChosenCard }> = [
        ...words.map((one, at) => ({ row: one.row, ofWord: { ...one, own: owns[at] } })),
        ...others.map((row) => ({ row })),
      ];
      const areFew = new Set(all.map(({ row }) => topDeck(row.deck))).size <= MOST_DECKS;
      for (const { row, ofWord } of all) {
        if (row.type === NEW && !choice.fresh) continue;
        const look = lookOf(row);
        const word = ofWord && HAS_JAPANESE.test(ofWord.word) ? wordCard(ofWord) : undefined;
        if (!look && row.type === NEW && row.queue === SUSPENDED) {
          leave(left, 'pausedNew');
          continue;
        }
        if (!look && !word) {
          leave(left, 'noWord');
          continue;
        }
        const log = logOf(row.card);
        leave(left, 'practice', log.filter(isPractice).length);
        const deck = areFew ? topDeck(row.deck) : undefined;
        const card = {
          ...(word ?? { word: '' }),
          ...studiedOf(row, log, dayAt),
          ...(deck ? { deck } : {}),
          ...(look ? { look } : {}),
        };
        if (row.type === NEW) fresh.push({ due: row.due, ord: row.ord, card });
        else studied.push(card);
      }
      // New cards keep the order they had in the deck, where those of one note have the same number.
      fresh.sort((a, b) => a.due - b.due || a.ord - b.ord);
      return finish([...studied, ...fresh.map(({ card }) => card)], left, settings);
    },
  };
}

/** The decks that have notes, by name, from how many of each kind there are in each. */
export function decksWith(
  groups: ReadonlyArray<AnkiDeck['kinds'][number] & { deck: string }>,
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

/** The chosen deck with most of it studied, whose settings speak for the reader. */
export function mainDeck({ decks }: AnkiOverview, choice: AnkiChoice): AnkiDeck | undefined {
  const comes = (kind: string) => choice.asInAnki || choice.fields[kind] !== undefined;
  const studied = ({ kinds }: AnkiDeck) =>
    kinds.reduce((sum, { kind, notes, fresh }) => sum + (comes(kind) ? notes - fresh : 0), 0);
  return decks.filter(({ id }) => choice.decks.includes(id)).sort((a, b) => studied(b) - studied(a))[0];
}
