import type { ImportedNoteType, ImportedSettings, ImportSource } from '@brigadasos/nadeshiko-shared/studyImport';
import { type AnkiFileTools, NotAnAnkiFileError, openAnkiFile, openAnkiMedia } from '~/utils/ankiFile';
import { type AnkiChoice, type AnkiOverview, NOTHING } from '~/utils/studyImport/anki';
import { readCollection } from '~/utils/studyImport/ankiCollection';
import { isBackup, readBackup } from '~/utils/studyImport/backup';
import {
  chunkOf,
  type FileProblem,
  isRecord,
  type LeftBehind,
  type ReadCards,
  UnusableFileError,
} from '~/utils/studyImport/cards';
import { isJiten, readJiten } from '~/utils/studyImport/jiten';
import { isJpdb, readJpdb } from '~/utils/studyImport/jpdb';
import { type OwnFiles, packageFiles } from '~/utils/studyImport/ownFiles';
import { NotAZipError } from '~/utils/unzip';

/** Opens a file of any of the apps and keeps what it has at hand, to send it in parts. */

/** What was read, in numbers: the cards wait where they were read. */
export interface ReadSummary {
  cards: number;
  answers: number;
  settings: ImportedSettings | null;
  left: Partial<Record<LeftBehind, number>>;
  /** What the import begins with, when its cards are to look as they did there. */
  types?: ImportedNoteType[];
}

export interface FileWork extends Omit<OwnFiles, 'close'> {
  /** What it is, and what there is to choose from when it is from Anki. The content tells, whatever its name is. */
  open: (file: Blob, timeZone: string) => Promise<{ source: ImportSource; overview: AnkiOverview | null }>;
  /** Reads its cards, those chosen when it is from Anki. */
  read: (choice: AnkiChoice | null) => Promise<ReadSummary>;
  /** The body of the request with the cards from `from` on, and how many it has. */
  chunk: (from: number) => Promise<{ count: number; body: string }>;
  /** Lets go of its cards: only its pictures and sounds are left to come. */
  keepFiles: () => Promise<void>;
  /** Opens a package from Anki only for its pictures and sounds. */
  openFiles: (file: Blob) => Promise<void>;
}

/** Several times the largest history there is; a browser cannot hold much more text in one piece. */
const LONGEST_JSON = 200_000_000;
/** Every zip begins with these two letters. */
const ZIP_START = 'PK';

const FORMATS: ReadonlyArray<{
  source: ImportSource;
  is: (file: Record<string, unknown>) => boolean;
  read: (file: Record<string, unknown>) => ReadCards;
}> = [
  { source: 'nadeshiko', is: isBackup, read: readBackup },
  { source: 'jpdb', is: isJpdb, read: readJpdb },
  { source: 'jiten', is: isJiten, read: readJiten },
];

async function readJson(file: Blob): Promise<{ source: ImportSource; read: ReadCards }> {
  if (file.size > LONGEST_JSON) throw new UnusableFileError('tooBig');
  const text = await file.text();
  let content: unknown;
  try {
    content = JSON.parse(text);
  } catch {
    // It began well: a download cut short.
    throw new UnusableFileError(/^\s*\{\s*"/.test(text) ? 'damaged' : 'unknown');
  }
  if (!isRecord(content)) throw new UnusableFileError('unknown');
  for (const { source, is, read } of FORMATS) if (is(content)) return { source, read: read(content) };
  throw new UnusableFileError('unknown');
}

export const summaryOf = ({ cards, settings, left, types }: ReadCards): ReadSummary => ({
  cards: cards.length,
  answers: cards.reduce((sum, card) => sum + (card.reviews?.length ?? 0), 0),
  settings,
  left,
  types,
});
export const NOTHING_READ: ReadCards = { cards: [], settings: null, left: {} };

export function problemOf(error: unknown): FileProblem {
  if (error instanceof UnusableFileError) return error.problem;
  if (error instanceof NotAZipError || error instanceof NotAnAnkiFileError) return 'unknown';
  // As each browser and SQLite say it.
  return /out of memory|OOM|allocation|array length/i.test(String(error)) ? 'tooBig' : 'damaged';
}

/** `tools` are loaded only for a file from Anki. */
export function fileWork(tools: () => Promise<AnkiFileTools>): FileWork {
  let readCards: (choice: AnkiChoice | null) => ReadCards | Promise<ReadCards>;
  let read = NOTHING_READ;
  let forget = () => {};
  let files = packageFiles(new Map());

  return {
    async open(file, timeZone) {
      if ((await file.slice(0, ZIP_START.length).text()) !== ZIP_START) {
        const json = await readJson(file);
        readCards = () => json.read;
        return { source: json.source, overview: null };
      }
      const anki = await openAnkiFile(file, await tools());
      forget = anki.close;
      files = packageFiles(anki.media);
      const collection = readCollection(anki, timeZone);
      readCards = (choice) => collection.read(choice ?? NOTHING);
      return { source: 'anki', overview: collection.overview };
    },
    async read(choice) {
      read = await readCards(choice);
      return summaryOf(read);
    },
    chunk: (from) => chunkOf(read, from),
    async keepFiles() {
      read = NOTHING_READ;
      forget();
    },
    async openFiles(file) {
      files = packageFiles(await openAnkiMedia(file, (await tools()).unzstd));
    },
    here: (missing) => files.here(missing),
    pack: (missing, reader) => files.pack(missing, reader),
  };
}
