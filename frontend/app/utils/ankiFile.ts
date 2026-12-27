import type { Database, SqlJsStatic } from 'sql.js';
import { protoNumber, protoText, readProto } from '~/utils/protobuf';
import { openZip, type ZipFile } from '~/utils/unzip';

/** Opens the files Anki exports (`.apkg`, `.colpkg`), in the layout it writes today and in the two before it. */

export interface AnkiFileTools {
  SQL: SqlJsStatic;
  /** Unpacks zstd, which today's files use. */
  unzstd: (data: Uint8Array<ArrayBuffer>) => Uint8Array;
}

export interface AnkiMediaFile {
  /** Its bytes once out of the package. */
  size: number;
  read: () => Promise<Uint8Array<ArrayBuffer>>;
}
/** Pictures and sounds by the name cards call them. */
export type AnkiMedia = ReadonlyMap<string, AnkiMediaFile>;

export interface AnkiFile {
  db: Database;
  /** The version of the tables: 11 keeps note types and decks as JSON, 18 gives them tables of their own. */
  schema: number;
  media: AnkiMedia;
  close: () => void;
}

export interface NoteTypeText {
  id: number;
  name: string;
  css: string;
  fields: string[];
  cards: Array<{ name: string; front: string; back: string }>;
}

export class NotAnAnkiFileError extends Error {
  constructor() {
    super('not an Anki file');
    this.name = 'NotAnAnkiFileError';
  }
}

/** From this version of the tables on, note types, decks and options have one each. */
const HAS_TABLES = 18;

/** The fields of Anki's `MediaEntries` and of each of them. */
const ENTRIES = 1;
const NAME = 1;
const SIZE = 2;

/** What there is in the list of files of a package: the name each has in the zip and on the cards, and its size. */
function mediaEntries(packed: Uint8Array): Array<{ entry: string; name: string; size?: number }> {
  return (readProto(packed).get(ENTRIES) ?? []).map((raw, index) => {
    const entry = readProto(raw as Uint8Array);
    return { entry: String(index), name: protoText(entry, NAME), size: protoNumber(entry, SIZE) };
  });
}
/** In the older layouts nothing is packed twice, so the zip knows the size. */
const olderMediaEntries = (json: string): ReturnType<typeof mediaEntries> =>
  Object.entries(JSON.parse(json || '{}') as Record<string, string>).map(([entry, name]) => ({ entry, name }));

interface AnkiPackage {
  media: AnkiMedia;
  collection: () => Promise<Uint8Array>;
}

async function openPackage(file: Blob, unzstd: AnkiFileTools['unzstd']): Promise<AnkiPackage> {
  const zip = await openZip(file);
  const modern = zip.get('collection.anki21b');
  const collection = modern ?? zip.get('collection.anki21') ?? zip.get('collection.anki2');
  if (!collection) throw new NotAnAnkiFileError();
  const unpack = async (entry: ZipFile) =>
    modern ? (unzstd(await entry.read()) as Uint8Array<ArrayBuffer>) : await entry.read();

  const list = zip.get('media');
  const media = new Map<string, AnkiMediaFile>();
  if (list && list.size > 0) {
    const content = await unpack(list);
    const entries = modern ? mediaEntries(content) : olderMediaEntries(new TextDecoder().decode(content));
    for (const { entry, name, size } of entries) {
      const inZip = zip.get(entry);
      if (inZip) media.set(name.normalize('NFC'), { size: size ?? inZip.size, read: () => unpack(inZip) });
    }
  }
  return { media, collection: () => unpack(collection) };
}

/** Only its pictures and sounds, which needs much less than the whole. */
export const openAnkiMedia = async (file: Blob, unzstd: AnkiFileTools['unzstd']): Promise<AnkiMedia> =>
  (await openPackage(file, unzstd)).media;

export async function openAnkiFile(file: Blob, { SQL, unzstd }: AnkiFileTools): Promise<AnkiFile> {
  const { media, collection } = await openPackage(file, unzstd);
  const db = new SQL.Database(await collection());
  const schema = Number(db.exec('SELECT ver FROM col')[0]?.values[0]?.[0] ?? 0);
  if (schema >= HAS_TABLES) {
    // Names are sorted by a rule only Anki has, and SQLite refuses to read those tables without it.
    db.run(`PRAGMA writable_schema = ON;
      UPDATE sqlite_master SET sql = replace(sql, 'COLLATE unicase', '') WHERE sql LIKE '%unicase%';
      PRAGMA writable_schema = RESET;`);
  }
  return { db, schema, media, close: () => db.close() };
}

interface JsonNoteType {
  name: string;
  css: string;
  flds: Array<{ name: string; ord: number }>;
  tmpls: Array<{ name: string; ord: number; qfmt: string; afmt: string }>;
}

const byOrder = (a: { ord: number }, b: { ord: number }) => a.ord - b.ord;

export function noteTypes({ db, schema }: Pick<AnkiFile, 'db' | 'schema'>): NoteTypeText[] {
  if (schema < HAS_TABLES) {
    const models = JSON.parse(String(db.exec('SELECT models FROM col')[0]?.values[0]?.[0] ?? '{}'));
    return Object.entries(models as Record<string, JsonNoteType>).map(([id, type]) => ({
      id: Number(id),
      name: type.name,
      css: type.css,
      fields: [...type.flds].sort(byOrder).map((field) => field.name),
      cards: [...type.tmpls].sort(byOrder).map(({ name, qfmt, afmt }) => ({ name, front: qfmt, back: afmt })),
    }));
  }
  const CSS = 3;
  const FRONT = 1;
  const BACK = 2;
  const rows = (sql: string) => db.exec(sql)[0]?.values ?? [];
  const fields = rows('SELECT ntid, ord, name FROM fields').map(([type, ord, name]) => ({
    type: Number(type),
    ord: Number(ord),
    name: String(name),
  }));
  const cards = rows('SELECT ntid, ord, name, config FROM templates').map(([type, ord, name, config]) => {
    const text = readProto(config as Uint8Array);
    return {
      type: Number(type),
      ord: Number(ord),
      name: String(name),
      front: protoText(text, FRONT),
      back: protoText(text, BACK),
    };
  });
  return rows('SELECT id, name, config FROM notetypes').map(([rawId, name, config]) => {
    const id = Number(rawId);
    return {
      id,
      name: String(name),
      css: protoText(readProto(config as Uint8Array), CSS),
      fields: fields
        .filter((field) => field.type === id)
        .sort(byOrder)
        .map((field) => field.name),
      cards: cards
        .filter((card) => card.type === id)
        .sort(byOrder)
        .map(({ name: cardName, front, back }) => ({ name: cardName, front, back })),
    };
  });
}
