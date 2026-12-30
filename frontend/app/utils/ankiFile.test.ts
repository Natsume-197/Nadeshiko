import initSqlJs, { type SqlJsStatic } from 'sql.js';
import { beforeAll, describe, expect, test } from 'vitest';
import { NotAnAnkiFileError, noteTypes, openAnkiFile } from './ankiFile';
import { ankiPackage } from './ankiPackage';
import { zipParts } from './zip';

let SQL: SqlJsStatic;
beforeAll(async () => {
  SQL = await initSqlJs();
});

const encoder = new TextEncoder();
const decoder = new TextDecoder();
/** Stands for zstd: a byte in front says it was packed. */
const pack = (data: Uint8Array) => Uint8Array.from([1, ...data]);
const unzstd = (data: Uint8Array) => {
  if (data[0] !== 1) throw new Error('not packed');
  return data.subarray(1);
};
/** A field of a protobuf message that holds a text or another message. */
const field = (number: number, value: string | Uint8Array) => {
  const content = typeof value === 'string' ? encoder.encode(value) : value;
  return Uint8Array.from([number * 8 + 2, content.length, ...content]);
};
const join = (...parts: Uint8Array[]) => Uint8Array.from(parts.flatMap((part) => [...part]));

/** A file as Anki writes it since 2.1.50, with its own rule for sorting names. */
function modernFile(): Blob {
  const db = new SQL.Database();
  db.run(`
    CREATE TABLE col (id integer PRIMARY KEY, ver integer);
    INSERT INTO col VALUES (1, 18);
    CREATE TABLE notetypes (id integer PRIMARY KEY, name text, config blob);
    CREATE TABLE fields (ntid integer, ord integer, name text, config blob, PRIMARY KEY (ntid, ord)) WITHOUT ROWID;
    CREATE TABLE templates (ntid integer, ord integer, name text, config blob, PRIMARY KEY (ntid, ord)) WITHOUT ROWID;
    CREATE UNIQUE INDEX idx_fields_name_ntid ON fields (name, ntid);`);
  db.run('INSERT INTO notetypes VALUES (7, ?, ?)', ['Mining', field(3, '.card {}')]);
  db.run(`INSERT INTO fields VALUES (7, 1, 'Meaning', ?), (7, 0, 'Word', x'')`, [
    join(field(3, 'Meiryo'), Uint8Array.from([4 * 8, 32])),
  ]);
  db.run('INSERT INTO templates VALUES (7, 0, ?, ?)', ['Card 1', join(field(1, '{{Word}}'), field(2, '{{Meaning}}'))]);
  db.run(`PRAGMA writable_schema = ON;
    UPDATE sqlite_master SET sql = replace(sql, 'name text', 'name text COLLATE unicase') WHERE type = 'table';`);
  const collection = Uint8Array.from(db.export());
  const entry = (name: string, size: number) => field(1, join(field(1, name), Uint8Array.from([2 * 8, size])));
  const media = join(entry('scene.webp', 7), entry('猫.mp3', 5));
  return new Blob(
    zipParts([
      { name: 'collection.anki2', data: encoder.encode('for older versions: “please update”') },
      { name: 'collection.anki21b', data: pack(collection) },
      { name: 'media', data: pack(media) },
      { name: '0', data: pack(encoder.encode('picture')) },
      { name: '1', data: pack(encoder.encode('sound')) },
    ]),
  );
}

describe('a file from today’s Anki', () => {
  test('gives its note types', async () => {
    const file = await openAnkiFile(modernFile(), { SQL, unzstd });
    expect(file.schema).toBe(18);
    expect(noteTypes(file)).toEqual([
      {
        id: 7,
        name: 'Mining',
        isCloze: false,
        css: '.card {}',
        fields: [{ name: 'Word' }, { name: 'Meaning', font: 'Meiryo', size: 32 }],
        cards: [{ name: 'Card 1', front: '{{Word}}', back: '{{Meaning}}' }],
      },
    ]);
    file.close();
  });

  test('gives its pictures and sounds by the name cards call them', async () => {
    const { media } = await openAnkiFile(modernFile(), { SQL, unzstd });
    expect([...media].map(([name, { size }]) => [name, size])).toEqual([
      ['scene.webp', 7],
      ['猫.mp3', 5],
    ]);
    expect(decoder.decode(await media.get('猫.mp3')?.read())).toBe('sound');
  });
});

test('a file in the older layout, which is also ours', async () => {
  const blob = await ankiPackage(SQL, {
    deck: { id: 20, name: 'Nadeshiko' },
    preset: {
      id: 30,
      name: 'Nadeshiko',
      retention: 0.9,
      weights: [0.1],
      learningSteps: [10],
      relearningSteps: [10],
      newPerDay: 10,
      maxIntervalDays: 36_500,
    },
    noteType: { id: 10, name: 'Ours', card: 'Mining', fields: ['Word', 'Meaning'], front: 'f', back: 'b', css: 'c' },
    notes: [],
    media: [{ name: 'scene.webp', data: encoder.encode('picture') }],
    firstDay: { startsAt: 0, minutesWest: 0, dayStartHour: 4 },
    now: Date.parse('2026-03-10T17:00:00Z'),
  });
  const file = await openAnkiFile(blob, { SQL, unzstd });
  expect(file.schema).toBe(11);
  expect(noteTypes(file)).toEqual([
    {
      id: 10,
      name: 'Ours',
      isCloze: false,
      css: 'c',
      fields: [
        { name: 'Word', font: 'Arial', size: 20 },
        { name: 'Meaning', font: 'Arial', size: 20 },
      ],
      cards: [{ name: 'Mining', front: 'f', back: 'b' }],
    },
  ]);
  const picture = file.media.get('scene.webp');
  expect(picture?.size).toBe('picture'.length);
  expect(decoder.decode(await picture?.read())).toBe('picture');
});

test('any other zip is not an Anki file', async () => {
  const blob = new Blob(zipParts([{ name: 'photo.webp', data: encoder.encode('picture') }]));
  await expect(openAnkiFile(blob, { SQL, unzstd })).rejects.toThrow(NotAnAnkiFileError);
});
