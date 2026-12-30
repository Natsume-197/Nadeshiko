import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { User } from '@app/models';
import type { ImportedCard, StudyImport } from '@brigadasos/nadeshiko-shared/studyImport';
import { seedCoreFixtures } from '../fixtures/core';
import { request } from '../helpers/http';
import { useRawQueriesAgainstTestDb } from '../helpers/rawQuery';
import { setupTestSuite, TestDataSource } from '../helpers/setup';
import { lookupOf, manyWords, storeWords } from '../services/study/import/files';

const { send, requestStudyVocabulary, loadWordAttributionLookup } = vi.hoisted(() => ({
  send: vi.fn(),
  requestStudyVocabulary: vi.fn(),
  loadWordAttributionLookup: vi.fn(),
}));
vi.mock('@app/workers/pgBossClient', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@app/workers/pgBossClient')>()),
  getPgBoss: () => ({ send }),
}));
vi.mock('@app/workers/studyVocabularyQueue', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@app/workers/studyVocabularyQueue')>()),
  requestStudyVocabulary,
}));
vi.mock('@app/services/search/segmentDocument/wordAttributionLookup', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@app/services/search/segmentDocument/wordAttributionLookup')>()),
  loadWordAttributionLookup,
}));

import { AppDataSource } from '@config/database';
import { buildApplication } from '@config/application';
import { router } from '@config/routes';
import { AuthType } from '@app/models/ApiPermission';
import { clearAbandonedImports } from '@app/services/study/import/batches';
import { registerStudyImportWorker, type StudyImportJob } from '@app/workers/studyImportQueue';

setupTestSuite();
useRawQueriesAgainstTestDb();

const WORDS = manyWords(6);
const DAY = 86_400_000;

let signedIn: User | null;
let reader: User;
let other: User;

const app = buildApplication({
  rateLimit: false,
  beforeRoutes: [
    (req, _res, next) => {
      if (signedIn) {
        req.user = signedIn;
        req.auth = { type: AuthType.SESSION } as never;
      }
      next();
    },
  ],
  mountRoutes: (instance) => {
    instance.use('/', router);
  },
});

const path = (rest = '') => `/v1/user/study/imports${rest}`;
const post = (rest: string, body: object = {}) => request(app).post(path(rest)).send(body);
const get = (rest = '') => request(app).get(path(rest));
const start = async (cards: number, more: object = {}): Promise<StudyImport> =>
  (await post('', { source: 'anki', cards, ...more })).body.import;
const cards = (from = 0, to = 6): ImportedCard[] =>
  WORDS.slice(from, to).map((word) => ({
    word: word.text,
    reading: word.kana,
    state: 'review',
    dueAt: Date.now() + 5 * DAY,
    days: 10,
    reviews: [[Date.now() - 5 * DAY, 3, 4_000, 10]],
  }));
const cardCount = async (user: User): Promise<number> =>
  (await TestDataSource.query('SELECT count(*)::int AS n FROM "StudyCard" WHERE user_id = $1', [user.id]))[0].n;

/** The worker, as pg-boss has it: does the last thing that was asked for. */
type Handler = (jobs: object[]) => Promise<void>;
let work: Handler;
const doJob = (attempt = 0) => {
  const data: StudyImportJob = send.mock.lastCall?.[1];
  return work([{ id: 'job', data, retryCount: attempt, retryLimit: 2 }]);
};

/** An import with its cards in, as far as `ready`. */
async function readyImport(): Promise<string> {
  const { id } = await start(6);
  await post(`/${id}/cards`, { from: 0, cards: cards() });
  await post(`/${id}/check`);
  await doJob();
  return id;
}

beforeEach(async () => {
  vi.spyOn(AppDataSource, 'transaction').mockImplementation(((run: Parameters<typeof TestDataSource.transaction>[0]) =>
    TestDataSource.transaction(run as never)) as never);
  send.mockReset().mockResolvedValue('job');
  requestStudyVocabulary.mockReset().mockResolvedValue(undefined);
  loadWordAttributionLookup.mockReset().mockResolvedValue(lookupOf(WORDS));
  ({ regular: reader, david: other } = (await seedCoreFixtures()).users);
  signedIn = reader;
  await storeWords(WORDS);
  await registerStudyImportWorker({
    work: async (_queue: string, _options: object, handler: Handler) => {
      work = handler;
    },
  } as never);
});

describe('an import from the first request to the last', () => {
  it('receives the cards in pieces, says what it found, brings them in and takes them back', async () => {
    const settings = { retention: 0.99, weights: 'none', longestWait: 0, weekdayLoad: [0, 0, 0, 0, 0, 0, 0] };
    const started = await post('', { source: 'anki', cards: 6, settings });
    expect(started.status).toBe(201);
    expect(started.body.import).toEqual({
      id: expect.stringMatching(/^\d+$/),
      source: 'anki',
      kept: null,
      status: 'receiving',
      createdAt: expect.any(Number),
      cards: 6,
      received: 0,
      progress: 0,
      found: null,
      settings: { retention: 0.97 },
      error: null,
    });
    const { id } = started.body.import;

    await post(`/${id}/cards`, { from: 0, cards: cards(0, 4) });
    // The answer was lost, so the browser sends the piece again.
    expect((await post(`/${id}/cards`, { from: 0, cards: cards(0, 4) })).body.import.received).toBe(4);
    expect((await post(`/${id}/check`)).status).toBe(400);
    expect((await post(`/${id}/cards`, { from: 4, cards: cards(4) })).body.import.received).toBe(6);

    const checking = await post(`/${id}/check`);
    expect(checking.status).toBe(202);
    expect(checking.body.import).toMatchObject({ status: 'checking', progress: 0, received: 6 });
    expect((await post(`/${id}/check`)).body.import.status).toBe('checking');
    expect(send).toHaveBeenCalledTimes(1);
    await doJob();
    expect((await get(`/${id}`)).body.import).toMatchObject({
      status: 'ready',
      found: { words: 6, reviews: 6, due: 0 },
    });
    expect(await cardCount(reader)).toBe(0);

    const applying = await post(`/${id}/apply`, { settings: true });
    expect(applying.status).toBe(202);
    expect(applying.body.import).toMatchObject({ status: 'applying', received: 6 });
    await doJob();
    expect((await get(`/${id}`)).body.import).toMatchObject({ status: 'done', progress: 1, found: { words: 6 } });
    expect(await cardCount(reader)).toBe(6);
    expect(requestStudyVocabulary).toHaveBeenCalledWith(reader.id);

    const undone = await post(`/${id}/undo`);
    expect(undone.status).toBe(200);
    expect(undone.body.import).toMatchObject({ id, status: 'undone' });
    expect(await cardCount(reader)).toBe(0);
    // There is nothing left of it to say.
    expect((await get()).body.imports).toEqual([]);
  });

  it('needs a session, and is nobody else’s', async () => {
    const { id } = await start(6);
    const routes = () => [
      get(`/${id}`),
      post(`/${id}/cards`, { from: 0, cards: cards() }),
      post(`/${id}/check`),
      post(`/${id}/apply`),
      post(`/${id}/undo`),
      request(app).delete(path(`/${id}`)),
    ];

    signedIn = other;
    for (const answer of await Promise.all(routes())) expect(answer.status).toBe(404);
    // Sent by a page that still showed the reader before.
    expect((await post('', { source: 'anki', cards: 1, reader: reader.id })).status).toBe(403);
    expect((await get()).body).toEqual({ imports: [] });
    signedIn = null;
    for (const answer of await Promise.all([get(), post(''), ...routes()])) expect(answer.status).toBe(401);
    signedIn = reader;
    expect((await get(`/${id}`)).body.import).toMatchObject({ status: 'receiving', received: 0 });
    expect((await get('/moon')).status).toBe(404);
  });
});

describe('what the browser sends', () => {
  it.each([
    [{ source: 'moon', cards: 5 }],
    [{ source: 'anki', cards: 0 }],
    [{ source: 'anki', cards: 50_001 }],
    [{ source: 'anki' }],
  ])('refuses to start with %o', async (body) => {
    expect((await post('', body)).status).toBe(400);
  });

  it.each([
    [{ cards: [] }],
    [{ from: -1, cards: [] }],
    [{ from: 0, cards: {} }],
    [{ from: 0, cards: ['食べる'] }],
    [{ from: 0, cards: [{ word: '食べる' }] }],
    [{ from: 0, cards: [{ word: 5, state: 'new' }] }],
    [{ from: 0, cards: Array.from({ length: 501 }, () => ({ word: '食べる', state: 'new' })) }],
    // More than were announced.
    [{ from: 5, cards: [1, 2].map(() => ({ word: '食べる', state: 'new' })) }],
  ])('refuses these cards: %o', async (body) => {
    const { id } = await start(6);

    expect((await post(`/${id}/cards`, body)).status).toBe(400);
  });

  it('keeps what makes sense of a card and nothing else', async () => {
    const at = Date.UTC(2026, 0, 5);
    const { id } = await start(2);

    const sent = await post(`/${id}/cards`, {
      from: 0,
      cards: [
        {
          word: ' 食べ\u0000る\ud800 ',
          state: 'review',
          reading: 7,
          wordId: 1e12,
          dueAt: 0,
          days: 9e9,
          addedAt: at + 0.4,
          paused: 'yes',
          reviews: [
            [at + 5_000, 3, 90_000_000, 4.2, 'not an id', 'scene'],
            [at, 1, -5, -600],
            [at, 7, 0, 0],
            [5, 3, 0, 0],
            'answer',
          ],
          note: 'line\nline',
          key: '1:2',
          pinned: 1,
          admin: true,
        },
        { word: '', state: 'new' },
      ],
    });

    expect(sent.status).toBe(200);
    const rows: Array<{ data: unknown }> = await TestDataSource.query(
      'SELECT data FROM "StudyImportRow" WHERE batch_id = $1 ORDER BY n',
      [id],
    );
    expect(rows.map((row) => row.data)).toEqual([
      {
        word: '食べる',
        state: 'review',
        addedAt: at,
        note: 'line\nline',
        reviews: [
          [at, 1, 0, -600],
          [at + 5_000, 3, 3_600_000, 4],
        ],
      },
      { word: '', state: 'new', reviews: [] },
    ]);
  });
});

describe('one import at a time', () => {
  it('gives up the one that was left half way', async () => {
    const left = await readyImport();

    const { id } = await start(6);

    expect((await get(`/${left}`)).body.import.status).toBe('cancelled');
    expect((await get()).body.imports).toMatchObject([{ id, status: 'receiving' }]);
    expect((await post(`/${left}/apply`)).status).toBe(400);
    expect((await post(`/${left}/cards`, { from: 0, cards: cards() })).status).toBe(400);
    const waiting = await TestDataSource.query('SELECT count(*)::int AS n FROM "StudyImportRow"');
    expect(waiting).toEqual([{ n: 0 }]);
  });

  it('does not start another while one is coming in, unless its job died', async () => {
    const id = await readyImport();
    await post(`/${id}/apply`);

    expect((await post('', { source: 'jpdb', cards: 1 })).status).toBe(409);

    await TestDataSource.query(`UPDATE "StudyBatch" SET updated_at = now() - interval '2 hours' WHERE id = $1`, [id]);
    expect((await get(`/${id}`)).body.import.status).toBe('failed');
    expect((await post('', { source: 'jpdb', cards: 1 })).status).toBe(201);
    // The other one can still go on.
    expect((await post(`/${id}/apply`)).body.import.status).toBe('applying');
    await doJob();
    expect((await get(`/${id}`)).body.import.status).toBe('done');
  });

  it('can be given up until it begins to come in', async () => {
    const id = await readyImport();
    expect((await request(app).delete(path(`/${id}`))).status).toBe(204);
    expect((await request(app).delete(path(`/${id}`))).status).toBe(204);
    expect((await get(`/${id}`)).body.import.status).toBe('cancelled');

    const second = await readyImport();
    await post(`/${second}/apply`);
    expect((await request(app).delete(path(`/${second}`))).status).toBe(400);
    await doJob();
    expect((await request(app).delete(path(`/${second}`))).status).toBe(400);
  });
});

describe('when something goes wrong', () => {
  it('tries again by itself, and leaves it to the reader after the last time', async () => {
    const id = await readyImport();
    await post(`/${id}/apply`);
    loadWordAttributionLookup.mockResolvedValue(lookupOf([]));

    await expect(doJob(0)).rejects.toThrow('dictionary');
    expect((await get(`/${id}`)).body.import.status).toBe('applying');
    await expect(doJob(2)).rejects.toThrow('dictionary');
    expect((await get(`/${id}`)).body.import).toMatchObject({ status: 'failed', error: 'failed', progress: 0 });

    loadWordAttributionLookup.mockResolvedValue(lookupOf(WORDS));
    expect((await post(`/${id}/apply`)).body.import).toMatchObject({ status: 'applying', error: null });
    await doJob();
    expect((await get(`/${id}`)).body.import.status).toBe('done');
  });

  it('does not wait for a job that nobody could ask for', async () => {
    const { id } = await start(6);
    await post(`/${id}/cards`, { from: 0, cards: cards() });
    send.mockRejectedValueOnce(new Error('no queue'));

    expect((await post(`/${id}/check`)).status).toBe(500);
    expect((await get(`/${id}`)).body.import.status).toBe('failed');
    expect((await post(`/${id}/check`)).body.import.status).toBe('checking');
    await doJob();
    expect((await get(`/${id}`)).body.import.status).toBe('ready');
  });

  it('clears away after a week what nobody went on with', async () => {
    const done = await readyImport();
    await post(`/${done}/apply`);
    await doJob();
    const { id: left } = await start(6);
    await post(`/${left}/cards`, { from: 0, cards: cards() });
    const age = (days: number) =>
      TestDataSource.query('UPDATE "StudyBatch" SET updated_at = now() - make_interval(days => $1)', [days]);

    await age(6);
    await clearAbandonedImports(TestDataSource);
    expect((await get(`/${left}`)).body.import.received).toBe(6);
    await age(8);
    await clearAbandonedImports(TestDataSource);

    expect((await get()).body.imports).toMatchObject([{ id: done, status: 'done' }]);
    expect(await TestDataSource.query('SELECT 1 FROM "StudyImportRow"')).toEqual([]);

    // After a month nobody takes one back.
    await age(31);
    expect((await get()).body.imports).toEqual([]);
  });
});
