import type { ImportedCard, StudyImport } from '@brigadasos/nadeshiko-shared/studyImport';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { effectScope, nextTick, reactive, ref } from 'vue';
import { importServer } from '../../test/study-import-server';
import type { AnkiOverview } from '~/utils/studyImport/anki';
import { AnkiRefusedError } from '~/utils/studyImport/ankiRefusal';
import { chunkOf, UnusableFileError } from '~/utils/studyImport/cards';
import type { OtherApp } from '~/utils/studyImport/reading';
import { useStudyImport } from './useStudyImport';

const events: Array<[string, Record<string, unknown>]> = [];
vi.mock('~/utils/posthogClient', () => ({
  posthog: { capture: (event: string, details: Record<string, unknown>) => void events.push([event, details]) },
}));
const toasts: unknown[] = [];
vi.mock('~/utils/apiError', async (original) => ({
  ...(await original<typeof import('~/utils/apiError')>()),
  handleApiError: (_source: string, _error: unknown, options: { toastKey?: false } = {}) =>
    void (options.toastKey !== false && toasts.push(_source)),
}));
const opening = vi.hoisted(() => ({ file: vi.fn(), anki: vi.fn() }));
vi.mock('~/utils/studyImport/reading', () => ({ openFile: opening.file, openLiveAnki: opening.anki }));

const account = reactive({ userId: '7' as string | null, isLoggedIn: true, getBasicInfo: vi.fn() });
vi.stubGlobal('userStore', () => account);
const executeAction = vi.fn();
const anki = { executeAction, connectFailure: null as string | null };
vi.stubGlobal('ankiStore', () => anki);
/** What the reader told the browser about sites that want to reach their computer. */
const browser = { state: 'prompt' };
vi.stubGlobal('navigator', { permissions: { query: async () => browser } });
/** What AnkiConnect answers when it is asked to let us in. */
const permission = (result: Record<string, unknown>) => executeAction.mockResolvedValueOnce({ result, error: null });
const study = { load: vi.fn(), settings: ref({ timeZone: 'Asia/Tokyo' }) };
vi.stubGlobal('useStudy', () => study);
/** What brings the pictures and sounds, which has its own tests. */
const files = { load: vi.fn(), stop: vi.fn(), hold: vi.fn(), drop: vi.fn(), bring: vi.fn() };
vi.stubGlobal('useStudyFiles', () => files);
/** No Anki of theirs has our add-on: the page's own tests have one. */
vi.stubGlobal('useAnkiAddon', () => ({ history: ref(null), load: vi.fn() }));

const cards = (count: number): ImportedCard[] =>
  Array.from({ length: count }, (_, index) => ({ word: `語${index}`, state: 'review', reviews: [[index, 3, 0, 1]] }));
const OVERVIEW: AnkiOverview = { decks: [], kinds: [], noHistory: false, noMedia: false };
const CHOICE = { decks: ['1'], fields: { 1: 'Word' }, meanings: {}, fresh: true };

/** An app with these cards, as `reading.ts` opens it. */
function app(count: number, more: Partial<OtherApp> = {}): OtherApp {
  const all = cards(count);
  return {
    source: 'jpdb',
    overview: null,
    read: vi.fn(async (_choice, progress) => {
      progress(0.5);
      return { cards: count, answers: count, settings: null, left: { kanji: 2 } };
    }),
    chunk: vi.fn(async (from) => chunkOf({ cards: all }, from)),
    files: null,
    close: vi.fn(),
    ...more,
  };
}
const FILE = new File(['{}'], 'reviews.json');

let server: ReturnType<typeof importServer>;
let scope: ReturnType<typeof effectScope>;
const visit = () => {
  scope = effectScope();
  return scope.run(() => useStudyImport()) as ReturnType<typeof useStudyImport>;
};
/** Lets the server finish what it has in hand. */
const settle = () => vi.advanceTimersByTimeAsync(20_000);

beforeEach(() => {
  vi.useFakeTimers();
  server = importServer({ unknown: ['語1'] });
  vi.stubGlobal('$fetch', vi.fn(server.fetch));
  events.length = 0;
  toasts.length = 0;
  vi.clearAllMocks();
  Object.assign(account, { userId: '7', isLoggedIn: true });
});
afterEach(() => {
  scope.stop();
  vi.useRealTimers();
});

describe('a file', () => {
  test('is read, sent in parts and looked at by the server, and comes in when the reader says so', async () => {
    const opened = app(1_201);
    opening.file.mockResolvedValue(opened);
    const job = visit();
    await job.readFile(FILE);
    expect(opening.file).toHaveBeenCalledWith(FILE, 'Asia/Tokyo');
    expect(opened.chunk).toHaveBeenCalledTimes(3);
    expect(job.current.value?.status).toBe('checking');
    expect(job.work.value).toBeNull();
    // The cards are not kept once the server has them.
    expect(opened.close).toHaveBeenCalled();

    await settle();
    expect(job.current.value).toMatchObject({ status: 'ready', found: { words: 1_200, unknown: 1 } });
    expect(job.left.value[job.current.value?.id ?? '']).toEqual({ kanji: 2 });
    expect(study.load).not.toHaveBeenCalled();

    await job.apply({ settings: true, media: true });
    expect(job.current.value?.status).toBe('applying');
    await settle();
    expect(job.current.value?.status).toBe('done');
    expect(study.load).toHaveBeenCalled();
    expect(job.recent.value).toHaveLength(1);
    expect(events.map(([event]) => event)).toEqual(['study_import_read', 'study_imported']);
    expect(events[1]?.[1]).toMatchObject({ source: 'jpdb', words: 1_200, unknown: 1 });
  });

  test('says how much is sent', async () => {
    const shares: Array<number | null> = [];
    const job = visit();
    opening.file.mockResolvedValue(
      app(1_000, {
        chunk: async (from) => {
          shares.push(job.share.value);
          return chunkOf({ cards: cards(1_000) }, from);
        },
      }),
    );
    await job.readFile(FILE);
    expect(shares).toEqual([0, 0.5]);
  });

  test('that cannot be used says why, and the next one starts clean', async () => {
    const job = visit();
    opening.file.mockRejectedValueOnce(new UnusableFileError('noReadings'));
    await job.readFile(FILE);
    expect(job).toMatchObject({ problem: { value: 'noReadings' }, work: { value: null } });
    opening.file.mockResolvedValue(app(1));
    await job.readFile(FILE);
    expect(job.problem.value).toBeNull();
    expect(job.current.value?.status).toBe('checking');
  });

  test('from Jiten takes the parameters the reader pasted', async () => {
    const settings = { retention: 0.8 };
    opening.file.mockResolvedValue(app(1, { read: async () => ({ cards: 1, answers: 0, settings, left: {} }) }));
    await visit().readFile(FILE, [1, 2, 3]);
    expect(server.all()[0]?.settings).toEqual({ retention: 0.8, weights: [1, 2, 3] });
  });

  test('from Anki waits for the reader to choose, and lets them choose again', async () => {
    const read = vi.fn().mockRejectedValueOnce(new UnusableFileError('empty'));
    read.mockResolvedValue({ cards: 1, answers: 0, settings: null, left: {} });
    opening.file.mockResolvedValue(app(1, { source: 'anki', overview: OVERVIEW, read }));
    const job = visit();
    await job.readFile(FILE);
    expect(job).toMatchObject({ work: { value: 'choosing' }, source: { value: 'anki' } });
    expect(server.all()).toHaveLength(0);

    await job.bring(CHOICE);
    expect(job).toMatchObject({ work: { value: 'choosing' }, problem: { value: 'empty' } });
    await job.bring(CHOICE);
    expect(read).toHaveBeenLastCalledWith(CHOICE, expect.any(Function));
    expect(job.current.value?.status).toBe('checking');
  });
});

describe('when the server does not answer', () => {
  /** Fails the request number `turn` of the ones that end like this. */
  const failOnce = (ending: string, turn: number, status: number) => {
    let seen = 0;
    server.fails = (_method, path) => (path.endsWith(ending) && ++seen === turn ? status : undefined);
  };

  test('the sending waits, and goes on from there', async () => {
    const opened = app(1_201);
    opening.file.mockResolvedValue(opened);
    failOnce('/cards', 2, 503);
    const job = visit();
    await job.readFile(FILE);
    expect(job).toMatchObject({ problem: { value: 'lost' }, work: { value: 'sending' } });
    expect(job.share.value).toBeCloseTo(500 / 1_201);
    await job.send();
    expect(job.current.value?.status).toBe('checking');
    expect(vi.mocked(opened.chunk).mock.calls).toEqual([[0], [500], [500], [1_000]]);
    expect(server.all()).toHaveLength(1);
  });

  test('or gave this import up, it is sent again from the start', async () => {
    const opened = app(1_201);
    opening.file.mockResolvedValue(opened);
    failOnce('/cards', 2, 400);
    const job = visit();
    await job.readFile(FILE);
    expect(job.problem.value).toBe('lost');
    await job.send();
    expect(job.current.value).toMatchObject({ id: '2', status: 'checking' });
    expect(server.all().map(({ id, rows }) => [id, rows.size])).toEqual([['2', 1_201]]);
  });

  test('it is not sent to whoever has signed in meanwhile in another tab', async () => {
    opening.file.mockResolvedValue(app(1));
    failOnce('/imports', 1, 403);
    account.getBasicInfo.mockImplementationOnce(async () => void (account.userId = '8'));
    const job = visit();
    await job.readFile(FILE);
    await nextTick();
    expect([job.source.value, job.work.value, job.problem.value]).toEqual([null, null, null]);
    expect(server.all()).toEqual([]);
  });

  test('while it works, the page goes on asking', async () => {
    opening.file.mockResolvedValue(app(1));
    failOnce('/1', 1, 502);
    const job = visit();
    await job.readFile(FILE);
    await settle();
    expect(job.current.value?.status).toBe('ready');
    expect(toasts).toEqual([]);
  });

  test('an import given up in another tab leaves the page free', async () => {
    opening.file.mockResolvedValue(app(1));
    failOnce('/1', 1, 404);
    const job = visit();
    await job.readFile(FILE);
    await settle();
    expect(job.current.value).toBeNull();
  });
});

describe('coming back to the page', () => {
  const sent = async (status: StudyImport['status']) => {
    server.answer('POST', '/imports', { source: 'jiten', cards: 1 });
    server.answer('POST', '/imports/1/cards', { from: 0, cards: cards(1) });
    server.answer('POST', '/imports/1/check');
    Object.assign(server.all()[0] as object, { status });
    const job = visit();
    await job.load();
    return job;
  };

  test('finds the import that was going on', async () => {
    const job = await sent('checking');
    expect(job.current.value?.status).toBe('checking');
    await settle();
    expect(job.current.value?.status).toBe('ready');
    expect(events).toEqual([]);
  });

  test('finds the one that waits for an answer', async () => {
    expect((await sent('ready')).current.value?.id).toBe('1');
  });

  test.each(['done', 'receiving'] as const)('leaves one that is %s in the list', async (status) => {
    const job = await sent(status);
    expect(job.current.value).toBeNull();
    expect(job.recent.value).toMatchObject([{ id: '1', status }]);
  });

  test('sees the one from another tab when a new one is refused', async () => {
    const job = await sent('done');
    Object.assign(server.all()[0] as object, { status: 'applying', left: 1 });
    opening.file.mockResolvedValue(app(1));
    await job.readFile(FILE);
    expect(job).toMatchObject({ work: { value: null }, problem: { value: null }, current: { value: { id: '1' } } });
  });
});

describe('changing their mind', () => {
  test('before it comes in forgets it, here and on the server', async () => {
    opening.file.mockResolvedValue(app(1));
    const job = visit();
    await job.readFile(FILE);
    await settle();
    await job.leave();
    expect(job).toMatchObject({ current: { value: null }, work: { value: null }, recent: { value: [] } });
    expect(server.all()).toEqual([]);
  });

  test('in the middle of the sending stops it', async () => {
    const opened = app(2_000);
    const job = visit();
    opened.chunk = vi.fn(async (from) => {
      if (from === 500) void job.leave();
      return chunkOf({ cards: cards(2_000) }, from);
    });
    opening.file.mockResolvedValue(opened);
    await job.readFile(FILE);
    await settle();
    expect(opened.chunk).toHaveBeenCalledTimes(2);
    expect(opened.close).toHaveBeenCalled();
    expect(server.all()).toEqual([]);
  });

  test('afterwards takes everything back, also from the list', async () => {
    opening.file.mockResolvedValue(app(1));
    const job = visit();
    await job.readFile(FILE);
    await settle();
    await job.apply({ settings: false, media: false });
    await settle();
    study.load.mockClear();
    expect(await job.undo(job.recent.value[0] as StudyImport)).toBe(true);
    expect(job.current.value?.status).toBe('undone');
    expect(job.recent.value).toEqual([]);
    expect(study.load).toHaveBeenCalled();
    expect(events.at(-1)).toEqual(['study_import_undone', { source: 'jpdb', kept: false }]);
  });
});

test.each([
  ['the check', null, 'checking'],
  ['the import', { words: 1 }, 'applying'],
])('one that failed goes on with %s', async (_name, found, status) => {
  opening.file.mockResolvedValue(app(1));
  const job = visit();
  await job.readFile(FILE);
  Object.assign(server.all()[0] as object, { status: 'failed', found });
  await settle();
  expect(job.current.value?.status).toBe('failed');
  await job.goOn();
  expect(job.current.value?.status).toBe(status);
});

describe('the Anki on this computer', () => {
  test.each([
    ['permission_denied', { permission: 'denied' }],
    ['key', { permission: 'granted', requireApikey: true }],
  ])('is read only if it lets us in: %s', async (problem, answer) => {
    permission(answer);
    const job = visit();
    await job.readAnki();
    expect(job).toMatchObject({ problem: { value: problem }, work: { value: null } });
    expect(opening.anki).not.toHaveBeenCalled();
    expect(events.at(-1)).toEqual(['study_import_unreadable', { from: 'anki', problem }]);
  });

  test.each([
    ['unreachable', 'prompt', 'unreachable'],
    ['unreachable', 'denied', 'browser'],
    ['http_error', 'denied', 'http_error'],
  ])('says why it does not answer: %s, with the browser on %s', async (failure, state, problem) => {
    browser.state = state;
    executeAction.mockResolvedValueOnce(null);
    anki.connectFailure = failure;
    const job = visit();
    await job.readAnki();
    expect(job.problem.value).toBe(problem);
  });

  test('answers through its add-on', async () => {
    permission({ permission: 'granted', requireApikey: false });
    opening.anki.mockResolvedValue(app(1, { source: 'anki', overview: OVERVIEW }));
    const job = visit();
    await job.readAnki();
    expect(job.overview.value).toEqual(OVERVIEW);
    const [ask] = opening.anki.mock.calls[0] as [(action: string, params: object) => Promise<unknown>];
    executeAction.mockResolvedValueOnce({ result: ['Core'], error: null });
    expect(await ask('deckNames', {})).toEqual(['Core']);
    expect(executeAction).toHaveBeenCalledWith('deckNames', {}, { silent: true });
    anki.connectFailure = 'connect_error';
    executeAction.mockResolvedValueOnce({ result: null, error: 'unsupported action' });
    await expect(ask('nothing', {})).rejects.toMatchObject({ refusal: 'connect_error' });
  });

  test('stops answering half way: the choice is still there', async () => {
    permission({ permission: 'granted' });
    const read = vi.fn().mockRejectedValueOnce(new AnkiRefusedError('unreachable'));
    opening.anki.mockResolvedValue(app(1, { source: 'anki', overview: OVERVIEW, read }));
    const job = visit();
    await job.readAnki();
    await job.bring(CHOICE);
    expect(job).toMatchObject({ problem: { value: 'unreachable' }, work: { value: 'choosing' } });
  });
});

test('nothing of a reader is left for the next one', async () => {
  opening.file.mockResolvedValue(app(1));
  const job = visit();
  await job.readFile(FILE);
  await settle();
  Object.assign(account, { userId: null, isLoggedIn: false });
  await nextTick();
  expect(job).toMatchObject({ current: { value: null }, recent: { value: [] }, left: { value: {} } });
});

test('leaving the page ends the reading', async () => {
  let finish = (_app: OtherApp) => {};
  opening.file.mockReturnValue(new Promise((resolve) => (finish = resolve)));
  const opened = app(1);
  const job = visit();
  const reading = job.readFile(FILE);
  scope.stop();
  finish(opened);
  await reading;
  expect(opened.close).toHaveBeenCalled();
  expect(opened.read).not.toHaveBeenCalled();
});
