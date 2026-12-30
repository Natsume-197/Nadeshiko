import {
  IMPORT_CHUNK_CARDS,
  IMPORT_CHUNK_CHARS,
  IMPORT_MAX_CARDS,
  type ImportedCard,
  type ImportedNote,
  type ImportedNoteType,
  type ImportedSettings,
} from '@brigadasos/nadeshiko-shared/studyImport';

export {
  MAX_FILE_NAME,
  MAX_MEANING,
  MAX_NOTE,
  MAX_SENTENCE,
  textOf,
} from '@brigadasos/nadeshiko-shared/studyImport';

/** What the readers of every app's files share. Nothing in a file is trusted: a value of another kind is not there. */

/** What a file has that stays behind. */
export type LeftBehind =
  'kanji' | 'reverse' | 'sentences' | 'otherCards' | 'pausedNew' | 'noWord' | 'practice' | 'answers' | 'tooMany';

export interface ReadCards {
  cards: ImportedCard[];
  /** How the reader had the other app set up, when the file says it. */
  settings: ImportedSettings | null;
  left: Partial<Record<LeftBehind, number>>;
  /** The kinds of note of the cards that are to look as they did there. */
  types?: ImportedNoteType[];
  /** What a note says, for the first of its cards to bring it. It is read when that one is about to go: there is no room
   * for all of them at once. */
  noteOf?: (note: number) => Promise<ImportedNote | undefined>;
}

/** Why nothing can be read from a file. */
export type FileProblem = 'unknown' | 'damaged' | 'empty' | 'noReadings' | 'tooBig';

export class UnusableFileError extends Error {
  constructor(readonly problem: FileProblem) {
    super(`unusable file: ${problem}`);
    this.name = 'UnusableFileError';
  }
}

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The objects of a list. */
export const recordsOf = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value) ? value.filter(isRecord) : [];

export const numberOf = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined;

/** Longer than any word. */
export const MAX_WORD = 80;

/** From here on, numbers belong to names or to words an app made up, not to the dictionary. */
const DICTIONARY_END = 5_000_000;

export function dictionaryNumber(value: unknown): number | undefined {
  const id = numberOf(value);
  return id !== undefined && Number.isInteger(id) && id > 0 && id < DICTIONARY_END ? id : undefined;
}

/** One more thing left behind. */
export function leave(left: ReadCards['left'], what: LeftBehind, count = 1): void {
  if (count > 0) left[what] = (left[what] ?? 0) + count;
}

/** What was read, inside the limit of one import: the words with a history go first. */
export function finish(
  cards: ImportedCard[],
  left: ReadCards['left'],
  settings: ImportedSettings | null = null,
): ReadCards {
  if (cards.length === 0) throw new UnusableFileError('empty');
  if (cards.length <= IMPORT_MAX_CARDS) return { cards, settings, left };
  leave(left, 'tooMany', cards.length - IMPORT_MAX_CARDS);
  const answers = (card: ImportedCard) => card.reviews?.length ?? 0;
  const kept = [...cards].sort((a, b) => answers(b) - answers(a)).slice(0, IMPORT_MAX_CARDS);
  return { cards: kept, settings, left };
}

/** The body of the request that sends the cards from `from` on, as many as fit in one, and how many those are. */
export async function chunkOf(
  { cards, noteOf }: Pick<ReadCards, 'cards' | 'noteOf'>,
  from: number,
): Promise<{ count: number; body: string }> {
  const told = new Set(cards.slice(0, from).map(({ look }) => look?.note));
  const written: string[] = [];
  let size = 2;
  for (const card of cards.slice(from, from + IMPORT_CHUNK_CARDS)) {
    const { look } = card;
    const text = look && !told.has(look.note) ? await noteOf?.(look.note) : undefined;
    const json = JSON.stringify(text ? { ...card, look: { ...look, text } } : card);
    if (written.length > 0 && size + json.length > IMPORT_CHUNK_CHARS) break;
    told.add(look?.note);
    written.push(json);
    size += json.length + 1;
  }
  return { count: written.length, body: `{"from":${from},"cards":[${written.join(',')}]}` };
}
