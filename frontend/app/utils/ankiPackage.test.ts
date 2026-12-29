import initSqlJs, { type SqlJsStatic } from 'sql.js';
import { beforeAll, describe, expect, test } from 'vitest';
import { ANKI_NEW, ANKI_RELEARNING, ANKI_REVIEW, type AnkiCard, type AnkiNote, ankiPackage } from './ankiPackage';

let SQL: SqlJsStatic;
beforeAll(async () => {
  SQL = await initSqlJs();
});

const NOW = Date.parse('2026-03-10T17:00:00Z');
const encoder = new TextEncoder();

const card = (overrides: Partial<AnkiCard> = {}): AnkiCard => ({
  type: ANKI_NEW,
  suspended: false,
  due: 1,
  intervalDays: 0,
  reps: 0,
  lapses: 0,
  stepsLeft: 0,
  memory: null,
  ...overrides,
});
const note = (overrides: Partial<AnkiNote> = {}): AnkiNote => ({
  guid: 'nadeshiko:1:たべる',
  addedAt: NOW - 86_400_000,
  fields: ['食べる', 'to eat'],
  tags: ['nadeshiko'],
  card: card(),
  reviews: [],
  ...overrides,
});

/** Writes a deck and opens it again: its files by name, and its collection to ask. */
async function deckOf(notes: AnkiNote[], media = [{ name: 'scene.webp', data: encoder.encode('picture') }]) {
  const blob = await ankiPackage(SQL, {
    deck: { id: 20, name: 'Nadeshiko' },
    preset: {
      id: 30,
      name: 'Nadeshiko',
      retention: 0.87,
      weights: [0.1, 0.2],
      learningSteps: [1, 10],
      relearningSteps: [15],
      newPerDay: 12,
      maxIntervalDays: 180,
      weekdayLoad: [0, 1, 1, 0.3, 1, 1, 1],
    },
    noteType: {
      id: 10,
      name: 'Nadeshiko',
      fields: ['Word', 'Meaning'],
      front: '{{Word}}',
      back: '{{Meaning}}',
      css: '.card {}',
    },
    notes,
    media,
    firstDay: { startsAt: Date.parse('2026-03-08T09:00:00Z'), minutesWest: 300, dayStartHour: 4 },
    now: NOW,
  });
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const view = new DataView(bytes.buffer);
  const files: Record<string, Uint8Array> = {};
  for (let at = 0; view.getUint32(at, true) === 0x04034b50; ) {
    const size = view.getUint32(at + 18, true);
    const start = at + 30 + view.getUint16(at + 26, true);
    files[new TextDecoder().decode(bytes.subarray(at + 30, start))] = bytes.slice(start, start + size);
    at = start + size;
  }
  const db = new SQL.Database(files['collection.anki21']);
  const rows = (sql: string) => db.exec(sql)[0]?.values ?? [];
  const setting = (column: string) => JSON.parse(String(rows(`SELECT ${column} FROM col`)[0]?.[0]));
  return { files, rows, setting };
}

describe('ankiPackage', () => {
  test('the media are numbered, with their names in a list', async () => {
    const { files } = await deckOf([note()]);
    expect(Object.keys(files).sort()).toEqual(['0', 'collection.anki21', 'media']);
    expect(JSON.parse(new TextDecoder().decode(files.media))).toEqual({ 0: 'scene.webp' });
    expect(new TextDecoder().decode(files['0'])).toBe('picture');
  });

  test('a note keeps its fields, its mark for next time and the checksum Anki compares by', async () => {
    const { rows } = await deckOf([note({ fields: ['<b>食べる</b>', 'to eat'] })]);
    // SHA-1 of 食べる starts with 21dac084.
    expect(rows('SELECT guid, mid, tags, flds, csum FROM notes')).toEqual([
      ['nadeshiko:1:たべる', 10, ' nadeshiko ', '<b>食べる</b>\u001fto eat', 0x21dac084],
    ]);
  });

  test('a pasted character that Anki would refuse the whole file for is left out', async () => {
    const { rows } = await deckOf([note({ fields: ['食\u001fべる', 'to\u0000 eat\u001f\n(a\tmeal) \ud83c🍚'] })]);
    // With the checksum of 食べる.
    expect(rows('SELECT flds, sfld, csum FROM notes')).toEqual([
      ['食べる\u001fto eat\n(a\tmeal) 🍚', '食べる', 0x21dac084],
    ]);
  });

  test('each state goes to the queue Anki looks for it in', async () => {
    const memory = { s: 5, d: 6, dr: 0.9, decay: 0.15, lrt: 1 };
    const { rows } = await deckOf([
      note(),
      note({ card: card({ type: ANKI_REVIEW, due: 4, intervalDays: 9, reps: 3, memory }) }),
      note({ card: card({ type: ANKI_RELEARNING, due: 1_773_162_000, intervalDays: 1, stepsLeft: 1, lapses: 2 }) }),
      note({ card: card({ type: ANKI_REVIEW, suspended: true }) }),
    ]);
    expect(rows('SELECT type, queue, due, ivl, factor, reps, lapses, left, data FROM cards ORDER BY id')).toEqual([
      [0, 0, 1, 0, 0, 0, 0, 0, '{}'],
      [2, 2, 4, 9, 2500, 3, 0, 0, '{"s":5,"d":6,"dr":0.9,"decay":0.15,"lrt":1}'],
      [3, 1, 1_773_162_000, 1, 2500, 0, 2, 1, '{}'],
      [2, -1, 1, 0, 2500, 0, 0, 0, '{}'],
    ]);
  });

  test('two notes and two answers of the same moment do not share a number', async () => {
    const review = { at: NOW, ease: 3, interval: 2, lastInterval: 0, factor: 500, ms: 4000, kind: 0 as const };
    const { rows } = await deckOf([note({ reviews: [review, { ...review, ease: 1 }] }), note({ reviews: [review] })]);
    const added = NOW - 86_400_000;
    expect(rows('SELECT id FROM notes ORDER BY id')).toEqual([[added], [added + 1]]);
    expect(rows('SELECT id, cid, ease, ivl, lastIvl, factor, time, type FROM revlog ORDER BY id')).toEqual([
      [NOW, added, 3, 2, 0, 500, 4000, 0],
      [NOW + 1, added, 1, 2, 0, 500, 4000, 0],
      [NOW + 2, added + 1, 3, 2, 0, 500, 4000, 0],
    ]);
  });

  test('the collection counts days from the reader’s own first day', async () => {
    const { rows, setting } = await deckOf([]);
    expect(rows('SELECT crt, ver FROM col')).toEqual([[Date.parse('2026-03-08T09:00:00Z') / 1000, 11]]);
    expect(setting('conf')).toMatchObject({ creationOffset: 300, rollover: 4 });
  });

  test('the deck brings its preset, with the reader’s own weights', async () => {
    const { setting } = await deckOf([]);
    expect(setting('decks')[20]).toMatchObject({ name: 'Nadeshiko', conf: 30 });
    expect(setting('dconf')[30]).toMatchObject({
      name: 'Nadeshiko',
      desiredRetention: 0.87,
      sm2Retention: 0.87,
      fsrsParams6: [0.1, 0.2],
      // From Monday on.
      easyDaysPercentages: [1, 1, 0.5, 1, 1, 1, 0],
      new: { perDay: 12, delays: [1, 10] },
      lapse: { delays: [15] },
      rev: { maxIvl: 180 },
    });
  });

  test('the note type has its fields in order and its two sides', async () => {
    const type = (await deckOf([])).setting('models')[10];
    expect(type.flds.map((field: { name: string; ord: number }) => [field.ord, field.name])).toEqual([
      [0, 'Word'],
      [1, 'Meaning'],
    ]);
    expect(type.tmpls[0]).toMatchObject({ qfmt: '{{Word}}', afmt: '{{Meaning}}' });
    expect(type.css).toBe('.card {}');
  });
});
