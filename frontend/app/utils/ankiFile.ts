import type { AnkiField, AnkiNoteType } from '@brigadasos/nadeshiko-shared/ankiTemplate';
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
  /** 1 when its cards are the gaps of a text. */
  type?: number;
  css: string;
  flds: Array<{ name: string; ord: number; font?: string; size?: number }>;
  tmpls: Array<{ name: string; ord: number; qfmt: string; afmt: string }>;
}

const byOrder = (a: { ord: number }, b: { ord: number }) => a.ord - b.ord;
/** What a field says of how an answer is typed in it, when it says anything. */
const fieldOf = (name: string, font: string | undefined, size: number | undefined): AnkiField => ({
  name,
  ...(font && { font }),
  ...(size && { size }),
});

/** The fields of Anki's `Notetype.Config`, and of the ones of its fields and of its templates. */
const [KIND, CSS] = [1, 3];
const CLOZE = 1;
const [FONT, FONT_SIZE] = [3, 4];
const [FRONT, BACK] = [1, 2];

export function noteTypes({ db, schema }: Pick<AnkiFile, 'db' | 'schema'>): Array<AnkiNoteType & { id: number }> {
  if (schema < HAS_TABLES) {
    const models = JSON.parse(String(db.exec('SELECT models FROM col')[0]?.values[0]?.[0] ?? '{}'));
    return Object.entries(models as Record<string, JsonNoteType>).map(([id, type]) => ({
      id: Number(id),
      name: type.name,
      isCloze: type.type === CLOZE,
      css: type.css,
      fields: [...type.flds].sort(byOrder).map(({ name, font, size }) => fieldOf(name, font, size)),
      cards: [...type.tmpls].sort(byOrder).map(({ name, qfmt, afmt }) => ({ name, front: qfmt, back: afmt })),
    }));
  }
  const rows = (sql: string) => db.exec(sql)[0]?.values ?? [];
  /** The ones of a table that each kind of note has, in their order. */
  const ofType = (table: 'fields' | 'templates') => {
    const all = rows(`SELECT ntid, name, config FROM ${table} ORDER BY ntid, ord`);
    return (id: number) =>
      all
        .filter(([type]) => Number(type) === id)
        .map(([, name, config]) => ({ name: String(name), config: readProto(config as Uint8Array) }));
  };
  const [fields, templates] = [ofType('fields'), ofType('templates')];
  return rows('SELECT id, name, config FROM notetypes').map(([rawId, name, rawConfig]) => {
    const id = Number(rawId);
    const config = readProto(rawConfig as Uint8Array);
    return {
      id,
      name: String(name),
      isCloze: protoNumber(config, KIND) === CLOZE,
      css: protoText(config, CSS),
      fields: fields(id).map((field) =>
        fieldOf(field.name, protoText(field.config, FONT), protoNumber(field.config, FONT_SIZE)),
      ),
      cards: templates(id).map((card) => ({
        name: card.name,
        front: protoText(card.config, FRONT),
        back: protoText(card.config, BACK),
      })),
    };
  });
}
