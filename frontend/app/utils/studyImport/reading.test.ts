import type { MissingFile } from '@brigadasos/nadeshiko-shared/studyImport';
import initSqlJs from 'sql.js';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { ankiFile, unzstd } from '../../../test/anki-file';
import { NOON } from '../../../test/study-fixtures';
import { fileWork, problemOf } from './openFile';
import { openFile, openLiveAnki, openPackageFiles } from './reading';
import type { WorkRequest } from './worker';

/** The worker, in the same thread. */
class NearWorker {
  static last: NearWorker;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: (() => void) | null = null;
  terminate = vi.fn();
  private work = fileWork(async () => ({ SQL: await initSqlJs(), unzstd }));

  constructor() {
    NearWorker.last = this;
  }

  postMessage(request: WorkRequest) {
    // A real worker only gets copies, and refuses what cannot be copied.
    const { what, with: values } = structuredClone(request);
    const run = this.work[what] as (...all: unknown[]) => Promise<unknown>;
    run(...values).then(
      (value) => this.onmessage?.({ data: { value: structuredClone(value) } }),
      (error) => this.onmessage?.({ data: { problem: problemOf(error) } }),
    );
  }
}

afterEach(() => vi.unstubAllGlobals());

const reviews = [{ timestamp: NOON / 1000, grade: 'okay' }];
const file = (content: unknown) => new File([JSON.stringify(content)], 'reviews.json');

describe('a file', () => {
  test('is read in the worker, and its cards are asked for in parts', async () => {
    vi.stubGlobal('Worker', NearWorker);
    const app = await openFile(file({ cards_vocabulary_jp_en: [{ spelling: '猫', reviews }] }), 'UTC');
    expect(app).toMatchObject({ source: 'jpdb', overview: null });
    expect(await app.read(null, () => {})).toEqual({ cards: 1, answers: 1, settings: null, left: {} });
    expect(await app.chunk(0)).toMatchObject({ count: 1 });
    app.close();
    expect(NearWorker.last.terminate).toHaveBeenCalled();
  });

  test('that cannot be used says why and ends the worker', async () => {
    vi.stubGlobal('Worker', NearWorker);
    await expect(openFile(file({ something: 'else' }), 'UTC')).rejects.toMatchObject({ problem: 'unknown' });
    expect(NearWorker.last.terminate).toHaveBeenCalled();
  });

  test('that the worker dies with is a damaged one', async () => {
    vi.stubGlobal(
      'Worker',
      class extends NearWorker {
        override postMessage() {
          queueMicrotask(() => this.onerror?.());
        }
      },
    );
    await expect(openFile(file({}), 'UTC')).rejects.toMatchObject({ problem: 'damaged' });
  });

  test('from Anki has its pictures and sounds too, after its cards or by itself', async () => {
    vi.stubGlobal('Worker', NearWorker);
    const spec = {
      created: NOON / 1000,
      decks: [{ id: 1, name: 'Japanese' }],
      kinds: [{ id: 2, name: 'Core', fields: ['Word', 'Audio'], fronts: ['{{Word}}'] }],
      notes: [{ id: 3, kind: 2, values: ['食べる', '[sound:taberu.mp3]'], cards: [{ id: 4, deck: 1 }] }],
      media: [{ name: 'taberu.mp3', data: 'taberu' }],
    };
    const deck = new File([ankiFile(await initSqlJs(), spec, 'old')], 'deck.apkg');
    const wanted: MissingFile[] = [[9, 2, 'taberu.mp3', 6]];
    const app = await openFile(deck, 'UTC');
    for (const files of [app.files?.(), await openPackageFiles(deck)]) {
      expect(await files?.here(wanted)).toEqual(wanted);
      expect(await (await files?.pack(wanted, 7))?.body?.text()).toBe('{"reader":7,"files":[[9,2,6]]}\ntaberu');
      files?.close();
    }
    expect(NearWorker.last.terminate).toHaveBeenCalled();
    await expect(openPackageFiles(file({}))).rejects.toMatchObject({ problem: 'unknown' });
  });
});

test('the open Anki gives its cards in parts like a file', async () => {
  const note = { noteId: 7, modelName: 'Core', fields: { Word: { value: '食べる', order: 0 } } };
  const found = (...lists: number[][]) => lists.map((result) => ({ result, error: null }));
  const answers: Record<string, unknown> = {
    deckNames: ['Japanese'],
    modelNames: ['Core'],
    multi: found([], [], [7], [7]),
    notesInfo: [note],
    modelTemplates: { 'Card 1': { Front: '{{Word}}', Back: '' } },
    cardsInfo: [{ ...note, cardId: 8, note: 7, type: 0, queue: 0, due: 1, ord: 0, interval: 0 }],
    getReviewsOfCards: { 8: [] },
    getDeckConfig: null,
  };
  const app = await openLiveAnki(async (action) => answers[action], 'UTC');
  expect(app).toMatchObject({ source: 'anki', overview: { noHistory: false, decks: [{ id: 'Japanese' }] } });
  answers.getMediaFilesNames = ['taberu.mp3'];
  const progress = vi.fn();
  // What it answers to is the deck, and the cards that it remembers.
  answers.multi = found([8]);
  const read = await app.read({ decks: ['Japanese'], fields: { Core: 'Word' }, meanings: {}, fresh: true }, progress);
  expect(read).toEqual({ cards: 1, answers: 0, settings: expect.objectContaining({ fsrs: 6 }), left: {} });
  expect(progress).toHaveBeenLastCalledWith(1);
  expect(JSON.parse((await app.chunk(0)).body)).toEqual({
    from: 0,
    cards: [{ word: '食べる', state: 'new', deck: 'Japanese' }],
  });

  answers.retrieveMediaFile = btoa('taberu');
  const { body } = (await app.files?.().pack([[9, 2, 'taberu.mp3', 0]], 7)) ?? {};
  expect(await body?.text()).toBe('{"reader":7,"files":[[9,2,6]]}\ntaberu');
  expect((await app.chunk(0)).count).toBe(0);
});
