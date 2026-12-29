import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppDataSource } from '@config/database';
import { buildApplication } from '@config/application';
import { router } from '@config/routes';
import { AuthType } from '@app/models/ApiPermission';
import { resetStudySourceCaches } from '@app/services/study/sources';
import * as wordSets from '@app/services/vocabulary/wordSets';
import { seedCoreFixtures } from '../fixtures/core';
import { request } from '../helpers/http';
import { useRawQueriesAgainstTestDb } from '../helpers/rawQuery';
import { setupTestSuite, TestDataSource } from '../helpers/setup';
import { NOMU, seedDeck, seedWords, TABERU } from '../helpers/studyFixtures';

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
  wordSets.resetWordSetCache();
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

describe('how much Japanese they know', () => {
  const rankNow = async () => {
    const [user] = await TestDataSource.query('SELECT frequency_bootstrap_rank AS rank FROM "User" WHERE id = $1', [
      app.locals.reader.id,
    ]);
    return user.rank;
  };
  const level = (answer: unknown) => request(app).put('/v1/user/vocabulary/level').send({ level: answer });
  /** Each list, with what the reader says of it. */
  const listsNow = async (): Promise<Record<string, string>> => {
    const said = await TestDataSource.query(
      `SELECT w.slug, u.state FROM "UserWordSet" u JOIN "WordSet" w ON w.id = u.set_id WHERE u.user_id = $1 ORDER BY w.id`,
      [app.locals.reader.id],
    );
    return Object.fromEntries(
      said.map(({ slug, state }: { slug: string; state: number }) => [slug, state === 1 ? 'known' : 'ignored']),
    );
  };
  beforeEach(async () => {
    resetStudySourceCaches();
    await seedWords([{ ...NOMU, rank: 3_000 }]);
    await TestDataSource.query(`DELETE FROM "WordSet"`);
    for (const [slug, words] of [
      ['jlpt-n5', [TABERU.id]],
      ['jlpt-n4', [SHIGOTO]],
      ['jlpt-n3', [NOMU.id]],
      ['jlpt-n2', []],
      ['jlpt-n1', []],
      ['slang', []],
    ] as const)
      await TestDataSource.query(
        `INSERT INTO "WordSet" (slug, name, rule_json, word_ids, word_count) VALUES ($1, $1, '{}', $2::int[], $3)`,
        [slug, words, words.length],
      );
    wordSets.resetWordSetCache();
  });
  const say = (slug: string, state: number) =>
    TestDataSource.query(
      `INSERT INTO "UserWordSet" (user_id, set_id, state) SELECT $1, id, $3 FROM "WordSet" WHERE slug = $2`,
      [app.locals.reader.id, slug, state],
    );

  it('starting from nothing is kept, and leaves a level that they have said since', async () => {
    const { body } = await post('/test', { level: 'n5', answers: [] }).expect(200);
    await post('/zero', { undo: body.undo }).expect(204);
    expect(await rankNow()).toBe(0);
    expect(await listsNow()).toEqual({});
    expect((await request(app).get(`${base}/brought`).expect(200)).body.known).toBe(0);

    await level('n4').expect(200);
    await post('/zero', {}).expect(204);
    expect(await rankNow()).toBe(1_500);
    await post('/zero', { undo: { at: 'yesterday' } }).expect(400);
  });

  it('a lower level takes the place of the one before, lists included', async () => {
    expect((await level('n3').expect(200)).body.counts.known).toBe(3);
    expect(await listsNow()).toEqual({ 'jlpt-n5': 'known', 'jlpt-n4': 'known', 'jlpt-n3': 'known' });
    expect((await level('n5').expect(200)).body.counts.known).toBe(2);
    expect([await rankNow(), await listsNow()]).toEqual([800, { 'jlpt-n5': 'known' }]);
    expect((await level('zero').expect(200)).body.counts.known).toBe(0);
    expect([await rankNow(), await listsNow()]).toEqual([0, {}]);
  });

  it('leaves their marks, the other lists, and one that they do not want to see', async () => {
    await mark(NOMU.id, 1);
    await say('slang', 1);
    await say('jlpt-n4', 4);
    await level('n5').expect(200);
    expect(await listsNow()).toEqual({ 'jlpt-n5': 'known', 'jlpt-n4': 'ignored', slang: 'known' });
    await level('n4').expect(200);
    expect(await listsNow()).toMatchObject({ 'jlpt-n4': 'ignored' });
    expect(await rows('mark')).toMatchObject([{ word_id: NOMU.id, state: 1 }]);
  });

  it('takes no other answer', async () => {
    await level('n1').expect(400);
    await level(undefined).expect(400);
    expect(await rankNow()).toBeNull();
  });

  it('writes the words of a list as their cards do, and finds them by any spelling', async () => {
    await seedWords([{ id: 1628530, kanji: ['此れ'], kana: ['これ'], gloss: 'this' }]);
    await TestDataSource.query(`UPDATE dict.sense SET misc = '{uk}' WHERE word_id = 1628530`);
    await TestDataSource.query(`UPDATE "WordSet" SET word_ids = $1::int[] WHERE slug = 'jlpt-n5'`, [
      [TABERU.id, 1628530],
    ]);
    wordSets.resetWordSetCache();
    const [{ id }] = await TestDataSource.query(`SELECT id FROM "WordSet" WHERE slug = 'jlpt-n5'`);
    const words = async (q = '') => {
      const { body } = await request(app).get(`/v1/user/vocabulary/word-sets/${id}/words`).query({ q }).expect(200);
      return body.words.map(({ headword }: { headword: string }) => headword).toSorted();
    };
    expect(await words()).toEqual(['これ', '食べる'].toSorted());
    expect(await words('此れ')).toEqual(['これ']);
    expect(await words('たべ')).toEqual(['食べる']);
    expect(await words('this')).toEqual(['これ']);
  });

  it('says which lists their decks teach', async () => {
    const taught = async () => {
      const { body } = await request(app).get('/v1/user/vocabulary/word-sets').expect(200);
      return body.wordSets.flatMap((set: { slug: string; learning: boolean }) => (set.learning ? [set.slug] : []));
    };
    vi.spyOn(wordSets, 'loadCurrentWordSets').mockImplementation((db) => wordSets.loadWordSetsMap(db));
    expect(await taught()).toEqual([]);
    await seedDeck(app.locals.reader.id, [{ kind: 'word_set', list: 'jlpt-n4' }]);
    expect(await taught()).toEqual(['jlpt-n4']);
  });
});
