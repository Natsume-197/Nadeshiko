import { cardTemplatePath } from '#shared/utils/cardTemplates';
import { usualWeights } from '@brigadasos/nadeshiko-shared/fsrs';
import initSqlJs from 'sql.js';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { effectScope, ref } from 'vue';
import {
  DAY,
  exportedCard,
  NOON,
  noteType,
  ownScene,
  reviewSchedule,
  RULES,
  scene,
  settings,
} from '../../test/study-fixtures';
import type { ExportedCard } from '~/utils/study';
import { useCardTemplates } from './useCardTemplates';
import { ankiSize, useStudyExport } from './useStudyExport';
import { useNadeshikoNotes } from './useNadeshikoNotes';
import { useStudyFace } from './useStudyFace';

const downloads: Array<{ name: string; content: Blob | string }> = [];
vi.mock('~/utils/episodeExport', async (original) => ({
  ...(await original<typeof import('~/utils/episodeExport')>()),
  download: (name: string, content: Blob | string) => void downloads.push({ name, content }),
}));
vi.mock('~/utils/ankiPackage', async (original) => ({
  ...(await original<typeof import('~/utils/ankiPackage')>()),
  loadSqlite: () => initSqlJs(),
}));
vi.mock('~/utils/apiError', () => ({ handleApiError: vi.fn() }));
const captured: unknown[] = [];
vi.mock('~/utils/posthogClient', () => ({
  posthog: { capture: (event: string, details: unknown) => void captured.push([event, details]) },
}));
vi.stubGlobal('useI18n', () => ({ t: (key: string) => key, locale: ref('en') }));
vi.stubGlobal('useMediaName', () => ({ mediaName: (media: { nameEn: string }) => media.nameEn }));
vi.stubGlobal('useTranslationVisibility', () => ({ englishMode: ref('show'), spanishMode: ref('show') }));
vi.stubGlobal('useTranslationLanguages', () => ({ languages: ref(['EN']), dictionaryGlossLanguages: ref(['en']) }));
vi.stubGlobal('useHiraganaVisibility', () => ({ furiganaMode: ref('show') }));
vi.stubGlobal('useContentRating', () => ({ shouldBlur: (rating: string) => rating === 'QUESTIONABLE' }));
vi.stubGlobal('useRuntimeConfig', () => ({ public: { cardOrigin: 'https://cards.test' } }));
vi.stubGlobal('useStudyFace', useStudyFace);
vi.stubGlobal('useNadeshikoNotes', useNadeshikoNotes);
vi.stubGlobal('useCardTemplates', useCardTemplates);
vi.stubGlobal('window', { location: { origin: 'https://nadeshiko.test' } });

let cards: ExportedCard[];
let pageSize: number;
let template: string;
let weights: readonly number[];
const HOST = `https://cards.test${cardTemplatePath('kiku')}`;
/** A community template, as its host hands it out. */
const KIKU = {
  id: 77,
  name: 'Kiku',
  card: 'Mining',
  fields: ['Expression', 'Unknown', 'Sentence', 'Picture'],
  front: '{{Expression}}',
  back: '{{Sentence}}',
  css: '.card {}',
  files: ['_kiku.js', '_kiku.css'],
  license: 'Copyright (c) 2025 youyoumu',
};
const asked: string[] = [];
const queries: Array<Record<string, string>> = [];
/** Pages of the reader's cards, as the server hands them out. */
vi.stubGlobal('$fetch', async (url: string, options?: { query: Record<string, string>; signal: AbortSignal }) => {
  const [, type] = /\/note-types\/(\d+)$/.exec(url) ?? [];
  if (type) return noteType({ name: `Kind ${type}` });
  if (!options) return url === `${HOST}note-type.json` ? KIKU : Promise.reject(new Error(url));
  const { query, signal } = options;
  signal.throwIfAborted();
  queries.push(query);
  const from = Number(query.after);
  const page = cards.slice(from, from + pageSize);
  const next = from + pageSize < cards.length ? String(from + pageSize) : null;
  const chosen = settings({ options: { ...settings().options, template } });
  const shown = query.content ? page : page.map((card) => ({ ...card, content: undefined }));
  return {
    cards: shown,
    next,
    ...(from === 0 ? { total: cards.length, settings: chosen, rules: { ...RULES, weights }, sources: [] } : {}),
  };
});
let broken: (url: string) => boolean;
/** Bytes of each picture, when they matter. */
let heavy: number;
vi.stubGlobal('fetch', async (url: string, { signal }: { signal: AbortSignal }) => {
  signal.throwIfAborted();
  asked.push(url);
  if (heavy && url.endsWith('.webp')) return { ok: true, arrayBuffer: async () => new ArrayBuffer(heavy) };
  return broken(url) ? new Response('', { status: 404 }) : new Response(`bytes of ${url}`);
});
const on = (device: 'iPhone' | 'X11; Linux x86_64') =>
  vi.stubGlobal('navigator', { userAgent: `Mozilla/5.0 (${device})`, maxTouchPoints: 0 });

const word = (n: number): ExportedCard => {
  const card = exportedCard({ key: `${n}:たべる:reading`, addedAt: NOON - DAY + n });
  return { ...card, content: card.content && { ...card.content, scene: scene(`scene-${n}`) } };
};

let scope: ReturnType<typeof effectScope>;
let study: ReturnType<typeof useStudyExport>;
beforeEach(() => {
  vi.useFakeTimers({ now: NOON, toFake: ['Date'] });
  cards = [word(1), word(2), word(3)];
  pageSize = 2;
  template = 'nadeshiko';
  weights = RULES.weights;
  broken = () => false;
  heavy = 0;
  on('X11; Linux x86_64');
  for (const list of [downloads, asked, queries, captured]) list.length = 0;
  scope = effectScope();
  study = scope.run(() => useStudyExport()) as ReturnType<typeof useStudyExport>;
});
afterEach(() => {
  scope.stop();
  vi.useRealTimers();
});

/** What a deck holds, asked to its own database. */
async function deck(content: Blob | string, sql: string) {
  const bytes = new Uint8Array(await (content as Blob).arrayBuffer());
  const view = new DataView(bytes.buffer);
  const start = 30 + view.getUint16(26, true);
  const SQL = await initSqlJs();
  return new SQL.Database(bytes.slice(start, start + view.getUint32(18, true))).exec(sql)[0]?.values ?? [];
}

test('the spreadsheet has every word, page after page, under today’s date', async () => {
  await study.save('csv');
  expect(downloads.map((file) => file.name)).toEqual(['nadeshiko-2026-03-10.csv']);
  const lines = String(downloads[0]?.content).trim().split('\r\n');
  expect(lines).toHaveLength(4);
  expect(lines[3]).toContain('/sentence/scene-3');
  expect([study.ready.value, study.words.value, study.total.value]).toEqual(['csv', 3, 3]);
  expect(captured).toEqual([['study_exported', { format: 'csv', words: 3, missing_files: 0 }]]);
});

test('the backup has the history and the settings, and not what the dictionary says', async () => {
  await study.save('json');
  const backup = JSON.parse(String(downloads[0]?.content));
  expect(backup).toMatchObject({ type: 'nadeshiko-study', settings: { newPerDay: 10 } });
  expect(backup.cards.map((card: ExportedCard) => [card.key, card.content])).toEqual([
    ['1:たべる:reading', undefined],
    ['2:たべる:reading', undefined],
    ['3:たべる:reading', undefined],
  ]);
});

test('the backup has how the cards of a deck of Anki looked there', async () => {
  const look = (type: number, note: number) => ({ type, note, ord: 0, text: { data: `t${note}`, files: [] } });
  const grammar = { ...exportedCard({ key: 'note:jg.1', word: '〜たら', look: look(31, 700) }), content: undefined };
  cards = [{ ...word(1), look: look(31, 800) }, grammar, { ...word(3), look: look(32, 900) }];
  await study.save('json');
  expect(queries.map((query) => query.looks)).toEqual([1, 1]);
  const backup = JSON.parse(String(downloads[0]?.content));
  expect(backup.noteTypes).toEqual([noteType({ name: 'Kind 31' }), noteType({ name: 'Kind 32' })]);
  expect(backup.cards.map((card: ExportedCard) => [card.word, card.look?.type])).toEqual([
    ['食べる', 0],
    ['〜たら', 0],
    ['食べる', 1],
  ]);
});

describe('cards that are of no word', () => {
  const grammar = (n: number): ExportedCard => ({
    ...exportedCard({ key: `note:jg.${n}`, word: '〜たら' }),
    content: undefined,
  });

  test('stay out of the Anki deck, which says how many, and are in the spreadsheet', async () => {
    cards = [word(1), grammar(1), grammar(2)];
    await study.save('anki');
    expect(await deck(downloads[0]?.content ?? '', 'SELECT guid FROM notes')).toEqual([['nadeshiko:1:たべる']]);
    expect([study.left.value, study.words.value, study.ready.value]).toEqual([2, 3, 'anki']);
    await study.save('csv');
    expect(study.left.value).toBe(0);
    expect(String(downloads[1]?.content)).toMatch(/\r\n〜たら,.*,card,/);
  });

  test('make no Anki deck by themselves', async () => {
    cards = [grammar(1), grammar(2), grammar(3)];
    await study.save('anki');
    expect(downloads).toEqual([]);
    expect([study.left.value, study.words.value, study.ready.value]).toEqual([3, 3, 'anki']);
  });
});

describe('the Anki deck', () => {
  test('has a note per word, with its picture and its sounds', async () => {
    cards[1] = { ...word(2), schedule: reviewSchedule(), suspended: true };
    await study.save('anki');
    expect(downloads.map((file) => file.name)).toEqual(['nadeshiko-2026-03-10.apkg']);
    const file = downloads[0]?.content ?? '';
    expect(await deck(file, 'SELECT guid FROM notes ORDER BY id')).toEqual([
      ['nadeshiko:1:たべる'],
      ['nadeshiko:2:たべる'],
      ['nadeshiko:3:たべる'],
    ]);
    expect(await deck(file, 'SELECT type, queue, due FROM cards ORDER BY id')).toEqual([
      [0, 0, 1],
      [2, -1, 0],
      [0, 0, 2],
    ]);
    // The word's own recording is the same for the three, so it is asked for once.
    expect(asked.sort()).toEqual([
      'https://cdn.test/pitch/taberu-2.opus',
      'https://cdn.test/scene-1.mp3',
      'https://cdn.test/scene-1.webp',
      'https://cdn.test/scene-2.mp3',
      'https://cdn.test/scene-2.webp',
      'https://cdn.test/scene-3.mp3',
      'https://cdn.test/scene-3.webp',
    ]);
  });

  test('has the picture and the sounds that a card brought, by the names they have here', async () => {
    const card = word(1);
    const own = ownScene();
    const content = card.content && { ...card.content, scene: null, own, wordSound: '/d/own.v1.pass/word-1.ogg' };
    cards = [{ ...card, content }];
    await study.save('anki');
    expect(asked.filter((url) => url.startsWith('/d/')).sort()).toEqual([
      '/d/own.v1.pass/picture-1.jpg',
      '/d/own.v1.pass/sound-1.mp3',
      '/d/own.v1.pass/word-1.ogg',
    ]);
    const [note] = await deck(downloads[0]?.content ?? '', 'SELECT flds FROM notes');
    const fields = String(note?.[0]).split('\u001f');
    expect(fields).toEqual(
      expect.arrayContaining(['[sound:word-1.ogg]', '[sound:sound-1.mp3]', '<img src="picture-1.jpg">']),
    );
  });

  test('a word that is practised by ear too has two notes', async () => {
    cards = [word(1), { ...word(1), key: '1:たべる:listening' }];
    await study.save('anki');
    const notes = await deck(downloads[0]?.content ?? '', 'SELECT guid, flds FROM notes ORDER BY id');
    expect(notes.map(([guid]) => guid)).toEqual(['nadeshiko:1:たべる', 'nadeshiko:1:たべる:listening']);
    // The field that makes the front of the second one only a sound.
    expect(notes.map(([, fields]) => String(fields).split('\u001f').at(-2))).toEqual(['', 'x']);
  });

  test('brings weights that Anki can read, also from FSRS-7', async () => {
    const [six, seven] = [usualWeights(6), usualWeights(7)];
    const own = six.map((weight, i) => (i === 0 ? 0.5 : weight));
    for (const [mine, theirs] of [
      [own, own],
      [seven, six],
    ] as const) {
      weights = mine;
      await study.save('anki');
      const [[presets]] = (await deck(downloads.pop()?.content ?? '', 'SELECT dconf FROM col')) as [[string]];
      const brought = Object.values(JSON.parse(presets) as Record<string, { fsrsParams6?: number[] }>);
      expect(brought.flatMap(({ fsrsParams6 }) => (fsrsParams6?.length ? [fsrsParams6] : []))).toEqual([theirs]);
    }
  });

  test('says how many pictures or sounds are missing, and leaves them out of the card', async () => {
    broken = (url) => url.endsWith('scene-1.webp');
    await study.save('anki');
    expect([study.ready.value, study.missing.value]).toEqual(['anki', 1]);
    const [first, second] = (await deck(downloads[0]?.content ?? '', 'SELECT flds FROM notes ORDER BY id')).map(
      (row) => row[0],
    );
    expect(first).not.toContain('<img');
    expect(second).toContain('<img src="scene-2.webp">');
  });

  const TWO_FILES = ['nadeshiko-2026-03-10-1.apkg', 'nadeshiko-2026-03-10-2.apkg'];

  test('goes out in several files when a phone has many words to put in it, each with its own', async () => {
    on('iPhone');
    pageSize = 40;
    cards = Array.from({ length: 482 }, (_, n) => word(n + 1));
    await study.save('anki');
    expect(downloads.map((file) => file.name)).toEqual(TWO_FILES);
    expect(await deck(downloads[0]?.content ?? '', 'SELECT count(*) FROM notes')).toEqual([[480]]);
    expect(await deck(downloads[1]?.content ?? '', 'SELECT count(*) FROM notes')).toEqual([[2]]);
    // New words keep their turn from one file to the next.
    expect(await deck(downloads[1]?.content ?? '', 'SELECT due FROM cards ORDER BY id')).toEqual([[481], [482]]);
  });

  test('goes out in several files when its pictures and sounds weigh more than a phone can take', async () => {
    on('iPhone');
    pageSize = 1;
    heavy = 55_000_000;
    await study.save('anki');
    expect(downloads.map((file) => file.name)).toEqual(TWO_FILES);
    expect(await deck(downloads[1]?.content ?? '', 'SELECT count(*) FROM notes')).toEqual([[1]]);
  }, 20_000);

  test('is guessed beforehand from its words, or from what they brought when that is more', () => {
    expect(ankiSize(1_000, 0)).toEqual({ bytes: 140_000_000, files: 1 });
    expect(ankiSize(10_000, 0)).toEqual({ bytes: 1_400_000_000, files: 3 });
    expect(ankiSize(5_900, 1_720_000_000)).toEqual({ bytes: 1_720_000_000, files: 4 });
    on('iPhone');
    expect(ankiSize(1_000, 0)).toEqual({ bytes: 140_000_000, files: 3 });
  });
});

describe('the Anki deck of a reader who studies with a community template', () => {
  beforeEach(() => {
    template = 'kiku';
  });

  test('is in that template, whole and unchanged', async () => {
    await study.save('anki');
    const file = downloads[0]?.content ?? '';
    const [collection] = await deck(file, 'SELECT models, decks FROM col');
    const [models, decks] = collection ?? [];
    const [noteType] = Object.values(JSON.parse(String(models))) as Array<Record<string, unknown>>;
    expect(noteType).toMatchObject({
      id: 77,
      name: 'Kiku',
      css: '.card {}',
      tmpls: [{ name: 'Mining', qfmt: '{{Expression}}', afmt: '{{Sentence}}' }],
    });
    // Old enough for Anki to keep the copy the reader may have changed.
    expect(noteType?.mod).toBe(1);
    const about = (Object.values(JSON.parse(String(decks))) as Array<{ desc: string }>).map((each) => each.desc);
    expect(about).toContain('Kiku 2.1.0 · MIT · https://github.com/youyoumu/kiku');
    expect((await deck(file, 'SELECT flds FROM notes ORDER BY id LIMIT 1'))[0]?.[0]).toBe(
      ['食べる', '', '毎日パンを<b>食べる</b>', '<img src="scene-1.webp">'].join('\u001f'),
    );
  });

  test('leaves the cards by ear with our own look, in the same deck', async () => {
    cards = [word(1), { ...word(2), key: '2:たべる:listening' }];
    await study.save('anki');
    const file = downloads[0]?.content ?? '';
    const [[models] = []] = await deck(file, 'SELECT models FROM col');
    const names = Object.values(JSON.parse(String(models))) as Array<{ id: number; name: string }>;
    expect(names.map(({ name }) => name).sort()).toEqual(['Kiku', 'Nadeshiko']);
    const ours = names.find(({ name }) => name === 'Nadeshiko')?.id;
    expect(await deck(file, 'SELECT guid, mid FROM notes ORDER BY id')).toEqual([
      ['nadeshiko:1:たべる', 77],
      ['nadeshiko:2:たべる:listening', ours],
    ]);
    expect(await deck(file, 'SELECT count(DISTINCT did) FROM cards')).toEqual([[1]]);
  });

  test('brings no look of ours when nothing is practised by ear', async () => {
    await study.save('anki');
    const [[models] = []] = await deck(downloads[0]?.content ?? '', 'SELECT models FROM col');
    expect(Object.keys(JSON.parse(String(models)))).toEqual(['77']);
  });

  test('brings the files the template needs only in the first of several, and its license in all of them', async () => {
    on('iPhone');
    pageSize = 480;
    cards = Array.from({ length: 481 }, (_, n) => word(n + 1));
    await study.save('anki');
    const inside = (n: number) => new Response(downloads[n]?.content).text();
    const [first, second] = [await inside(0), await inside(1)];
    expect(first).toContain(`bytes of ${HOST}_kiku.js`);
    expect(second).not.toContain('bytes of https://cards.test/');
    for (const file of [first, second]) {
      expect(file).toContain('"_kiku_LICENSE.txt"');
      expect(file).toContain('Copyright (c) 2025 youyoumu');
    }
  });

  test('says it failed when the template is out of reach, instead of changing the look', async () => {
    template = 'lapis';
    await study.save('anki');
    expect([study.failed.value, downloads.length]).toEqual(['anki', 0]);
  });

  test('says it failed when a file of the template is, which would leave the cards blank', async () => {
    broken = (url) => url.endsWith('_kiku.js');
    await study.save('anki');
    expect([study.failed.value, downloads.length]).toEqual(['anki', 0]);
  });
});

test('a sensitive scene is tagged, so that its picture comes covered', async () => {
  const [card] = cards;
  if (card?.content?.scene) card.content.scene.segment.contentRating = 'QUESTIONABLE';
  await study.save('anki');
  expect(await deck(downloads[0]?.content ?? '', 'SELECT tags FROM notes ORDER BY id')).toEqual([
    [' nadeshiko NSFW '],
    [' nadeshiko '],
    [' nadeshiko '],
  ]);
});

test('cancelling saves nothing and does not say it is ready', async () => {
  const saving = study.save('anki');
  expect(study.working.value).toBe('anki');
  study.cancel();
  await saving;
  expect(downloads).toEqual([]);
  expect([study.working.value, study.ready.value, study.failed.value]).toEqual([null, null, null]);
  await study.save('csv');
  expect(study.ready.value).toBe('csv');
});

test('a server that does not answer says it failed, and trying again works', async () => {
  const good = globalThis.$fetch;
  vi.stubGlobal('$fetch', async () => {
    throw new Error('down');
  });
  await study.save('csv');
  expect([study.failed.value, study.ready.value, downloads.length]).toEqual(['csv', null, 0]);
  vi.stubGlobal('$fetch', good);
  await study.save('csv');
  expect([study.failed.value, study.ready.value, downloads.length]).toEqual([null, 'csv', 1]);
});
