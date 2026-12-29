import type { MissingFile } from '@brigadasos/nadeshiko-shared/studyImport';
import initSqlJs from 'sql.js';
import { describe, expect, test, vi } from 'vitest';
import { ankiFile, unzstd } from '../../../test/anki-file';
import { exportedCard, NOON, settings } from '../../../test/study-fixtures';
import { backupFile } from '../studyFiles';
import { zipParts } from '../zip';
import { fileWork, problemOf } from './openFile';

const json = (value: unknown) => new Blob([JSON.stringify(value)]);
const jpdb = {
  cards_vocabulary_jp_en: [
    { vid: 1, spelling: '猫', reading: 'ねこ', reviews: [{ timestamp: NOON / 1000, grade: 'okay' }] },
    { vid: 2, spelling: '犬', reading: 'いぬ', reviews: [] },
  ],
};
const jiten = { exportDate: '2026-12-22', cards: [{ w: 1, s: 5, t: '猫', k: 'ねこ' }] };
const backup = backupFile({ cards: [], next: null, settings: settings(), decks: [] }, [exportedCard()], NOON);

const tools = vi.fn(async () => ({ SQL: await initSqlJs(), unzstd }));
const open = async (file: Blob) => {
  const work = fileWork(tools);
  return { work, ...(await work.open(file, 'America/Bogota')) };
};
const problemWith = (file: Blob) => open(file).then(() => null, problemOf);

test.each([
  ['jpdb', json(jpdb), 2, 1],
  ['jiten', json(jiten), 1, 0],
  ['nadeshiko', new Blob([backup]), 1, 0],
])('knows a file of %s by what it has', async (source, file, cards, answers) => {
  const opened = await open(file);
  expect(opened).toMatchObject({ source, overview: null });
  expect(await opened.work.read(null)).toMatchObject({ cards, answers });
  const { count, body } = await opened.work.chunk(0);
  expect(count).toBe(cards);
  expect(JSON.parse(body).cards).toHaveLength(cards);
  expect(tools).not.toHaveBeenCalled();
});

describe('a file from Anki', () => {
  const package_ = async () =>
    ankiFile(
      await initSqlJs(),
      {
        created: NOON / 1000,
        decks: [{ id: 1, name: 'Japanese' }],
        kinds: [{ id: 2, name: 'Core', fields: ['Word', 'Audio'], fronts: ['{{Word}}'] }],
        notes: [
          { id: 3, kind: 2, values: ['食べる', '[sound:taberu.mp3]'], cards: [{ id: 4, deck: 1 }] },
          { id: 5, kind: 2, values: ['飲む', ''], cards: [{ id: 6, deck: 1 }] },
        ],
        media: [{ name: 'taberu.mp3', data: 'taberu' }],
      },
      'new',
    );

  test('says what there is to choose from, and reads what is chosen as many times as needed', async () => {
    const { source, overview, work } = await open(await package_());
    expect(source).toBe('anki');
    expect(overview).toMatchObject({
      noHistory: true,
      decks: [{ id: '1', name: 'Japanese' }],
      kinds: [{ guess: 'Word' }],
    });
    const choice = { decks: ['1'], fields: { 2: 'Word' }, meanings: {}, fresh: true };
    await expect(work.read({ ...choice, decks: [] })).rejects.toMatchObject({ problem: 'empty' });
    expect(await work.read(choice)).toMatchObject({ cards: 2, answers: 0, left: {} });
    expect(JSON.parse((await work.chunk(1)).body)).toEqual({
      from: 1,
      cards: [{ word: '飲む', state: 'new', deck: 'Japanese' }],
    });
  });

  test('gives the pictures and sounds of its cards when they are asked for, by itself too', async () => {
    const wanted: MissingFile[] = [
      [9, 2, 'taberu.mp3', 6],
      [10, 2, 'other.mp3', 6],
    ];
    const { work } = await open(await package_());
    await work.read({ decks: ['1'], fields: { 2: 'Word' }, meanings: {}, fresh: true });
    expect(JSON.parse((await work.chunk(0)).body).cards[0].own).toEqual({ wordSound: ['taberu.mp3', 6] });
    await work.keepFiles();
    // Its cards are not needed any more, and take no room.
    expect((await work.chunk(0)).count).toBe(0);

    const later = fileWork(tools);
    await later.openFiles(await package_());
    for (const files of [work, later]) {
      const here = await files.here(wanted);
      expect(here).toEqual(wanted.slice(0, 1));
      const { count, body } = await files.pack(here, 7);
      expect([count, await body?.text()]).toEqual([1, '{"reader":7,"files":[[9,2,6]]}\ntaberu']);
    }
    await expect(later.openFiles(json(jpdb)).then(() => null, problemOf)).resolves.toBe('unknown');
  });

  test('is damaged when its collection cannot be read', async () => {
    const data = new TextEncoder().encode('no collection');
    expect(await problemWith(new Blob(zipParts([{ name: 'collection.anki21b', data }])))).toBe('damaged');
  });
});

test.each([
  ['a file cut short', new Blob([JSON.stringify(jpdb).slice(0, -20)]), 'damaged'],
  ['a picture', new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])]), 'unknown'],
  ['words in plain text', new Blob(['猫\tcat\n犬\tdog']), 'unknown'],
  ['JSON of something else', json([1, 2, 3]), 'unknown'],
  ['JSON of another app', json({ words: [] }), 'unknown'],
  ['a zip of something else', new Blob(zipParts([{ name: 'a.txt', data: new Uint8Array(1) }])), 'unknown'],
  ['the start of a zip', new Blob(['PK\x03\x04 and nothing more']), 'unknown'],
  ['an empty history', json({ cards_vocabulary_jp_en: [] }), 'empty'],
  ['a backup without the words', json({ exportDate: '2026-12-22', cards: [{ w: 1, s: 2 }] }), 'noReadings'],
])('says what is wrong with %s', async (_name, file, problem) => {
  expect(await problemWith(file)).toBe(problem);
});

test('does not try to read more than fits in memory', async () => {
  const huge = new Blob(['{"cards":[]}']);
  Object.defineProperty(huge, 'size', { value: 3_000_000_000 });
  expect(await problemWith(huge)).toBe('tooBig');
});

test('running out of memory is not a fault of the file', () => {
  expect(problemOf(new RangeError('Array buffer allocation failed'))).toBe('tooBig');
  expect(problemOf(new Error('out of memory'))).toBe('tooBig');
});
