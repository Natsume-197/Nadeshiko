import { beforeEach, expect, it, vi } from 'vitest';
import { AppDataSource } from '@config/database';
import { buildApplication } from '@config/application';
import { router } from '@config/routes';
import { AuthType } from '@app/models/ApiPermission';
import { resetWordSetCache } from '@app/services/vocabulary/wordSets';
import { seedCoreFixtures } from '../fixtures/core';
import { request } from '../helpers/http';
import { useRawQueriesAgainstTestDb } from '../helpers/rawQuery';
import { setupTestSuite, TestDataSource } from '../helpers/setup';
import { seedWords, TABERU } from '../helpers/studyFixtures';

vi.mock('@app/services/study/scenes', () => ({ pickScenes: async () => new Map() }));
setupTestSuite();
useRawQueriesAgainstTestDb();

const app = buildApplication({
  rateLimit: false,
  beforeRoutes: [
    (req, _res, next) => {
      req.user = app.locals.reader;
      if (req.user) req.auth = { type: AuthType.SESSION } as never;
      next();
    },
  ],
  mountRoutes: (instance) => {
    instance.use('/', router);
  },
});
const base = '/v1/user/welcome';
const SHIGOTO = 1304970;
const post = (path: string, body: object) =>
  request(app)
    .post(base + path)
    .send({ reader: app.locals.reader?.id, ...body });
beforeEach(async () => {
  vi.spyOn(AppDataSource, 'transaction').mockImplementation(((run: Parameters<typeof TestDataSource.transaction>[0]) =>
    TestDataSource.transaction(run as never)) as never);
  resetWordSetCache();
  app.locals.reader = (await seedCoreFixtures()).users.regular;
  await seedWords([
    { ...TABERU, rank: 100 },
    { id: SHIGOTO, kana: ['しごと'], rank: 200 },
  ]);
});

it('requires a session and rejects stale accounts, duplicate answers and unrelated ids', async () => {
  await post('/test', { level: 'n5', reader: -1, answers: [] }).expect(403);
  const answer = { id: TABERU.id, known: true };
  await post('/test', { level: 'n5', answers: [answer, answer] }).expect(400);
  await post('/test', { level: 'n5', answers: [{ id: 7, known: true }] }).expect(400);
  app.locals.reader = null;
  await request(app).get(base).expect(401);
});
const TABLE = { list: 'UserWordSet', mark: 'UserVocabularyMark' };
const rows = (table: keyof typeof TABLE) =>
  TestDataSource.query(`SELECT * FROM "${TABLE[table]}" WHERE user_id = $1`, [app.locals.reader.id]);
const mark = (word: number, state: number) =>
  TestDataSource.query(
    `INSERT INTO "UserVocabularyMark" (user_id, word_id, state, updated_at) VALUES ($1, $2, $3, now())
     ON CONFLICT (user_id, word_id) DO UPDATE SET state = $3, updated_at = now()`,
    [app.locals.reader.id, word, state],
  );

it('counts the level, excludes missed words, and restores the previous vocabulary', async () => {
  const first = await post('/test', { level: 'n5', answers: [] }).expect(200);
  expect(first.body.known).toBe(2);
  const second = await post('/test', {
    level: 'n5',
    undo: first.body.undo,
    answers: [
      { id: TABERU.id, known: false },
      { id: SHIGOTO, known: false, madeUp: true },
    ],
  }).expect(200);
  expect(second.body).toMatchObject({ known: 1, undo: { rank: { before: null }, marked: [TABERU.id], turned: [] } });
  expect((await request(app).get(`${base}/brought`).expect(200)).body).toMatchObject({
    known: 1,
    bars: [0.5, 0, 0, 0, 0, 0],
  });
  // The first one was already taken back by the second.
  expect((await post('/undo', { undo: first.body.undo }).expect(200)).body).toMatchObject({ known: 1 });
  const none = { known: 0, bars: [0, 0, 0, 0, 0, 0] };
  expect((await post('/undo', { undo: second.body.undo }).expect(200)).body).toEqual(none);
  expect((await post('/undo', { undo: second.body.undo }).expect(200)).body).toEqual(none);
});

it('goes by the last answer when the test is repeated', async () => {
  const missed = await post('/test', { level: 'n5', answers: [{ id: TABERU.id, known: false }] }).expect(200);
  expect(missed.body.known).toBe(1);
  // From another browser, that does not know what the first one changed.
  const { body } = await post('/test', { level: 'n5', answers: [{ id: TABERU.id, known: true }] }).expect(200);
  expect(body).toMatchObject({ known: 2, undo: { marked: [], turned: [TABERU.id] } });
  expect((await post('/undo', { undo: body.undo }).expect(200)).body.known).toBe(1);
  expect(await rows('mark')).toMatchObject([{ word_id: TABERU.id, state: 3 }]);
});

it('takes back only what is still as the test left it', async () => {
  const { body } = await post('/test', {
    level: 'n5',
    answers: [
      { id: TABERU.id, known: false },
      { id: SHIGOTO, known: false },
    ],
  }).expect(200);
  expect(body.known).toBe(0);
  // They learn one of them, and say that they know a hundred words.
  await mark(TABERU.id, 1);
  await TestDataSource.query('UPDATE "User" SET frequency_bootstrap_rank = 100 WHERE id = $1', [app.locals.reader.id]);
  expect((await post('/undo', { undo: body.undo }).expect(200)).body.known).toBe(1);
  expect(await rows('mark')).toMatchObject([{ word_id: TABERU.id, state: 1 }]);
  const [{ rank }] = await TestDataSource.query('SELECT frequency_bootstrap_rank AS rank FROM "User" WHERE id = $1', [
    app.locals.reader.id,
  ]);
  expect(rank).toBe(100);
});

it('leaves alone a word they do not want to see and restores a prior frequency threshold', async () => {
  await TestDataSource.query('UPDATE "User" SET frequency_bootstrap_rank = 150 WHERE id = $1', [app.locals.reader.id]);
  await mark(TABERU.id, 4);
  const { body } = await post('/test', { level: 'n5', answers: [{ id: TABERU.id, known: false }] }).expect(200);
  expect(body).toMatchObject({ known: 1, undo: { rank: { before: 150 }, marked: [], turned: [] } });
  expect((await post('/undo', { undo: body.undo }).expect(200)).body).toMatchObject({ known: 0 });
  expect(await rows('mark')).toMatchObject([{ word_id: TABERU.id, state: 4 }]);
});

it('takes back nothing that it did not write', async () => {
  const { body } = await post('/test', { level: 'n5', answers: [] }).expect(200);
  for (const wrong of [
    { at: 'yesterday' },
    { at: '2026-99-99T00:00:00.000000Z' },
    { rank: { before: null, after: -1 } },
    { lists: ['anime'] },
    { marked: [7] },
    { turned: 'all' },
  ])
    await post('/undo', { undo: { ...body.undo, ...wrong } }).expect(400);
});
