import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { reactive } from 'vue';
import type { SearchResult } from '~/types/search';
import { useStudyPicking, useStudyWords } from './useStudyWords';

/** What was said, and what it offered. */
const toasts: Array<{ message: string; action?: string; press?: () => unknown }> = [];
vi.stubGlobal('useActionToast', () => (message: string, action?: string, press?: () => unknown) => {
  toasts.push({ message, action, press });
});
const failed: string[] = [];
vi.mock('~/utils/apiError', () => ({ handleApiError: (source: string) => void failed.push(source) }));
vi.mock('~/utils/posthogClient', () => ({ posthog: { capture: vi.fn() } }));

const user = reactive({ isLoggedIn: true, userId: '7' });
const logins: string[] = [];
const pages: string[] = [];
const marks: Array<[number | number[], string | null]> = [];
/** The words whose state is asked again. */
const refreshed: number[][] = [];
vi.stubGlobal('useI18n', () => ({
  t: (key: string, values: Record<string, unknown> = {}) =>
    [key.replace('study.', ''), ...Object.values(values)].join(' '),
}));
vi.stubGlobal('userStore', () => user);
vi.stubGlobal('useRouter', () => ({ push: (path: string) => void pages.push(path) }));
vi.stubGlobal('useLocalePath', () => (path: string) => `/es${path}`);
vi.stubGlobal('useLoginModal', () => ({ openLoginModal: (from: string) => void logins.push(from) }));
vi.stubGlobal('useVocabulary', () => ({
  markWord: async (wordId: number, state: string | null) => void marks.push([wordId, state]),
  markWordsBulk: async (wordIds: number[], state: string | null) => void marks.push([wordIds, state]),
  refreshWords: async (wordIds: number[]) => void refreshed.push(wordIds),
}));

let known: Set<string>;
let paused: Set<string>;
/** What the reader had said of the words. */
let said: Array<{ wordId: number; state: string }>;
let refuses: boolean;
/** The words that they study of the episode. */
let heard: number;
const calls: Array<[string, unknown]> = [];
/** The account each change says its page belongs to. */
const readers = new Set<unknown>();
vi.stubGlobal('$fetch', async (url: string, options: { method?: string; body?: Record<string, unknown> } = {}) => {
  const call = `${options.method} ${url.replace('/v1/user/study', '')}`;
  const { reader, ...body } = options.body ?? {};
  readers.add(reader);
  calls.push([call, body]);
  if (refuses) throw new Error('no');
  if (call === 'POST /cards') {
    const { words } = body as unknown as { words: Array<{ wordId: number }> };
    const resting = words.map(({ wordId }) => `${wordId}:x:reading`).filter((key) => paused.has(key));
    return {
      cards: words.map(({ wordId }) => {
        const key = `${wordId}:x:reading`;
        const added = !known.has(key) || resting.includes(key);
        known.add(key);
        return { wordId, key, added };
      }),
      paused: resting,
      deck: { id: 3, name: 'Mine' },
      marks: said,
    };
  }
  if (call === 'POST /watched') return { id: 9, heard };
  return { cards: 1, undo: [] };
});

beforeEach(() => {
  known = new Set();
  paused = new Set();
  said = [];
  refuses = false;
  heard = 0;
  user.isLoggedIn = true;
  for (const list of [toasts, failed, logins, pages, calls, marks, refreshed]) list.length = 0;
  readers.clear();
});

afterEach(() => {
  if (calls.length > 0) expect([...readers]).toEqual([7]);
});

const TABERU = { wordId: 1, headword: '食べる', reading: 'たべる', segment: 'scene-1' };
const NOMU = { wordId: 2, headword: '飲む' };
const KEY = '1:x:reading';

describe('study', () => {
  test('adds the words, asks again how they stand and offers to undo', async () => {
    expect(await useStudyWords().study([TABERU], 'scene')).toBe(true);
    expect(calls).toEqual([
      [
        'POST /cards',
        { words: [{ wordId: 1, reading: 'たべる', segment: 'scene-1' }], from: 'scene', name: 'decks.firstName' },
      ],
    ]);
    expect(refreshed).toEqual([[1]]);
    expect(toasts).toMatchObject([{ message: 'add.added 1 食べる Mine', action: 'review.undo' }]);

    toasts[0]?.press?.();
    await vi.waitFor(() => expect(refreshed).toHaveLength(2));
    expect(calls[1]).toEqual(['POST /cards/actions', { action: 'remove', keys: [KEY] }]);
  });

  test('puts them in the deck that was asked for', async () => {
    await useStudyWords().study([TABERU], 'scene', 5);
    expect(calls).toMatchObject([['POST /cards', { deck: 5 }]]);
  });

  test('undo takes out only the words that were not there before', async () => {
    known.add(KEY);
    await useStudyWords().study([TABERU, NOMU], 'scene');
    toasts[0]?.press?.();
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[1]).toEqual(['POST /cards/actions', { action: 'remove', keys: ['2:x:reading'] }]);
  });

  test('undo pauses again the ones that were paused, whose cards nobody asked to lose', async () => {
    known.add(KEY);
    paused.add(KEY);
    await useStudyWords().study([TABERU, NOMU], 'scene');

    toasts[0]?.press?.();
    await vi.waitFor(() => expect(calls).toHaveLength(3));
    expect(calls.slice(1).map(([, body]) => body)).toEqual([
      { action: 'remove', keys: ['2:x:reading'] },
      { action: 'suspend', keys: [KEY] },
    ]);
    expect(marks).toEqual([]);
  });

  test('undo says again what the reader had said of them', async () => {
    said = [
      { wordId: 1, state: 'known' },
      { wordId: 2, state: 'ignored' },
    ];
    await useStudyWords().study([TABERU, NOMU], 'word');
    toasts[0]?.press?.();
    await vi.waitFor(() => expect(marks).toHaveLength(2));
    expect(marks).toEqual([
      [[1], 'known'],
      [[2], 'ignored'],
    ]);
  });

  test('words already studied say so, with nothing to undo', async () => {
    known.add(KEY);
    expect(await useStudyWords().study([TABERU], 'word')).toBe(true);
    expect(toasts).toEqual([{ message: 'add.already 1 食べる Mine' }]);
  });

  test('signed out, it asks to sign in and sends nothing', async () => {
    user.isLoggedIn = false;
    expect(await useStudyWords().study([TABERU], 'word')).toBe(false);
    await useStudyWords().choose('know', TABERU, undefined, 'word-card');
    expect(logins).toEqual(['study', 'study']);
    expect([calls, marks]).toEqual([[], []]);
  });

  test('a failure offers nothing to undo', async () => {
    refuses = true;
    expect(await useStudyWords().study([TABERU], 'word')).toBe(false);
    expect(failed).toEqual(['study:add-failed']);
    expect([toasts, refreshed]).toEqual([[], []]);
  });
});

describe('a choice in the menu of a word', () => {
  test.each([
    ['know', 'known'],
    ['ignore', 'ignored'],
    ['dontKnow', 'unknown'],
    ['dontIgnore', 'unknown'],
  ] as const)('%s says that it is %s', async (choice, state) => {
    await useStudyWords().choose(choice, TABERU, { card: KEY }, 'word-card');
    expect(marks).toEqual([[1, state]]);
    expect(calls).toEqual([]);
  });

  test.each([
    [TABERU, 'scene'],
    [NOMU, 'word'],
  ])('studying %o says that it was saved from a %s', async (word, from) => {
    await useStudyWords().choose('study', word, undefined, 'word-card');
    expect(calls).toMatchObject([['POST /cards', { from }]]);
  });

  test.each([
    ['stop', 'remove', 'restore', 'add.removed 食べる'],
    ['studyAgain', 'resume', 'suspend', 'add.resumed 食べる'],
  ] as const)('%s is undone with its history', async (choice, action, back, message) => {
    await useStudyWords().choose(choice, TABERU, { card: KEY }, 'word-card');
    expect(toasts).toMatchObject([{ message, action: 'review.undo' }]);
    toasts[0]?.press?.();
    await vi.waitFor(() => expect(refreshed).toEqual([[1], [1]]));
    expect(calls.map(([, body]) => body)).toEqual([
      { action, keys: [KEY] },
      { action: back, keys: [KEY] },
    ]);
  });

  test('a word without a card stops being studied with its mark', async () => {
    await useStudyWords().choose('stop', TABERU, undefined, 'word-card');
    expect(marks).toEqual([[1, null]]);
    expect(calls).toEqual([]);
  });

  test('says nothing when the server does not answer', async () => {
    refuses = true;
    await useStudyWords().choose('stop', TABERU, { card: KEY }, 'word-card');
    expect(failed).toEqual(['study:action-failed']);
    expect([toasts, refreshed]).toEqual([[], []]);
  });
});

describe('pickFrom', () => {
  const result = (textJa: object) => ({ segment: { publicId: 'scene-1', textJa } }) as unknown as SearchResult;

  test('keeps where the searched word is in the sentence', () => {
    const { pickFrom } = useStudyWords();
    pickFrom(result({ content: 'パンを食べる', matchSpans: [{ b: 3, e: 6, kind: 'word' }] }));
    expect(useStudyPicking().value).toEqual({ publicId: 'scene-1', text: 'パンを食べる', matches: [{ b: 3, e: 6 }] });
    pickFrom(result({ content: 'パンを食べる', highlight: '<em>パン</em>を食べる' }));
    expect(useStudyPicking().value?.matches).toEqual([{ b: 0, e: 2 }]);
  });

  test('signed out, it asks to sign in instead', () => {
    user.isLoggedIn = false;
    useStudyWords().pickFrom(result({ content: 'パン' }));
    expect(useStudyPicking().value).toBeNull();
    expect(logins).toEqual(['study']);
  });
});

describe('an episode that they watched', () => {
  const EPISODE = { media: 'bocchi', episode: 3 };

  test('offers to go over the words of it that they study', async () => {
    heard = 4;
    expect(await useStudyWords().watchEpisode(EPISODE)).toBe(true);
    expect(calls).toEqual([['POST /watched', EPISODE]]);
    expect(toasts).toMatchObject([{ message: 'watched.did', action: 'watched.goOver' }]);
    toasts[0]?.press?.();
    expect(pages).toEqual(['/es/study/review?heard=9']);
  });

  test('says no more when it has none', async () => {
    expect(await useStudyWords().watchEpisode(EPISODE)).toBe(true);
    expect(toasts).toEqual([{ message: 'watched.did' }]);
    refuses = true;
    expect(await useStudyWords().watchEpisode(EPISODE)).toBe(false);
    expect(failed).toEqual(['study:watched-failed']);
  });
});
