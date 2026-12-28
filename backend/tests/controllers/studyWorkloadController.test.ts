import { beforeEach, describe, expect, it, vi } from 'vitest';
import { studyDayOf, studyDayStart } from '@brigadasos/nadeshiko-shared/studyDay';
import type { User } from '@app/models';
import { seedCoreFixtures } from '../fixtures/core';
import { request } from '../helpers/http';
import { useRawQueriesAgainstTestDb } from '../helpers/rawQuery';
import { setupTestSuite, TestDataSource } from '../helpers/setup';
import { DAY, KAO, keyOf, knew, MINUTE, NOMU, seedWords, TABERU } from '../helpers/studyFixtures';

vi.mock('@app/services/study/scenes', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@app/services/study/scenes')>()),
  pickScenes: async () => new Map(),
}));
vi.mock('@app/workers/studyVocabularyQueue', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@app/workers/studyVocabularyQueue')>()),
  requestStudyVocabulary: async () => undefined,
}));

import { AppDataSource } from '@config/database';
import { buildApplication } from '@config/application';
import { router } from '@config/routes';
import { AuthType } from '@app/models/ApiPermission';

setupTestSuite();
useRawQueriesAgainstTestDb();

let signedIn: User | null;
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

const get = (path = '') => request(app).get(`/v1/user/study${path}`);
const send = (method: 'post' | 'patch', path: string, body: object = {}) =>
  request(app)[method](`/v1/user/study${path}`).send(body);
const today = () => studyDayOf(Date.now(), 'UTC', 4);

/** These words, learned last month until they had weeks. None waits yet. */
async function haveOldWords(): Promise<void> {
  const at = Date.now() - 40 * DAY;
  const reviews = [TABERU, NOMU, KAO].flatMap((word) =>
    [0, 11 * MINUTE, 3 * DAY, 15 * DAY].map((later) => knew(word, at + later)),
  );
  expect((await send('post', '/reviews', { reviews })).status).toBe(200);
}

const dates = async () => {
  const rows: Array<{ word_id: number; interval_days: number; due_at: Date }> = await TestDataSource.query(
    `SELECT word_id, interval_days, due_at FROM "StudyCard" WHERE user_id = $1 ORDER BY word_id`,
    [signedIn?.id],
  );
  return rows;
};

beforeEach(async () => {
  vi.spyOn(AppDataSource, 'transaction').mockImplementation(((run: Parameters<typeof TestDataSource.transaction>[0]) =>
    TestDataSource.transaction(run as never)) as never);
  const { users } = await seedCoreFixtures();
  signedIn = users.regular;
  other = users.kevin;
  await seedWords([TABERU, NOMU, KAO]);
});

it('needs a session, and a page of another account changes nothing', async () => {
  await haveOldWords();
  const before = await dates();
  const mine = signedIn;
  const calls = [
    () => send('post', '/dates/preview', { reader: mine?.id }),
    () => send('post', '/dates', { reader: mine?.id }),
    () => send('post', '/dates/1/undo', { reader: mine?.id }),
  ];

  signedIn = null;
  for (const call of [() => get('/catch-up'), ...calls]) expect((await call()).status).toBe(401);
  signedIn = other;
  for (const call of calls) expect((await call()).status).toBe(403);

  signedIn = mine;
  expect(await dates()).toEqual(before);
});

describe('coming back after a break', () => {
  /** So many reviews whose day came a week ago. */
  const pileUp = (cards: number) =>
    TestDataSource.query(
      `INSERT INTO "StudyCard" (user_id, word_id, reading, state, stability, difficulty, due_at, last_review_at,
                                interval_days, reps, added_from)
       SELECT $1, 5000000 + n, 'あ', 2, 10, 5, now() - interval '7 days', now() - interval '17 days', 10, 3, 'list'
         FROM generate_series(1, $2) n`,
      [signedIn?.id, cards],
    );

  it('says what waits and where each pace leads', async () => {
    await pileUp(120);

    expect((await get()).body.summary).toMatchObject({ behind: { waiting: 120 }, counts: { due: 120 } });
    const { status, body } = await get('/catch-up?timeZone=Asia/Tokyo');

    expect(status).toBe(200);
    expect(body).toMatchObject({ waiting: 120, usual: null });
    expect(body.choices.map((choice: { perDay: number }) => choice.perDay)).toEqual([20, 30, 50]);
    for (const { minutes, doneBy } of body.choices) {
      expect(minutes).toBeGreaterThan(0);
      expect(doneBy).toBeGreaterThan(today());
    }
  });

  it('is over by itself on the day that everything fits, and the page hears of it', async () => {
    await pileUp(60);
    const catchUp = { perDay: 40, since: today() - 3 };
    expect((await send('patch', '/settings', { options: { catchUp } })).status).toBe(200);
    expect((await get()).body).toMatchObject({
      settings: { options: { catchUp, caughtUp: null } },
      summary: { counts: { due: 40, canWait: 20 } },
    });

    await TestDataSource.query(`UPDATE "StudyCard" SET suspended_at = now() WHERE word_id > 5000040`);

    const over = { catchUp: null, caughtUp: today() };
    expect((await send('post', '/session')).body).toMatchObject({ settings: { options: over }, counts: { due: 40 } });
    expect((await get()).body).toMatchObject({
      settings: { options: over },
      summary: { counts: { due: 40, canWait: 0 } },
    });
  });
});

describe('going ahead with tomorrow', () => {
  it('is for the day it was asked on: a page left open overnight does not go another day ahead', async () => {
    const at = Date.now() - 3 * DAY;
    await send('post', '/reviews', { reviews: [knew(TABERU, at - 1000), knew(TABERU, at)] });
    const tomorrow = new Date(studyDayStart(today() + 1, 'UTC', 4)).toISOString();
    await TestDataSource.query(`UPDATE "StudyCard" SET state = 2, interval_days = 4, due_at = $1 WHERE word_id = $2`, [
      tomorrow,
      TABERU.id,
    ]);
    const keysFor = async (body: object) =>
      (await send('post', '/session', body)).body.cards.map((card: { key: string }) => card.key);

    expect(await keysFor({})).toEqual([]);
    expect(await keysFor({ ahead: today() })).toEqual([keyOf(TABERU)]);
    expect(await keysFor({ ahead: today() - 1 })).toEqual([]);
    expect(await keysFor({ ahead: true })).toEqual([]);
  });
});

describe('moving dates', () => {
  it('shows what settings not saved yet would do, without doing it', async () => {
    await haveOldWords();
    const before = await dates();

    const same = await send('post', '/dates/preview');
    const sooner = await send('post', '/dates/preview', { settings: { retention: 0.97 } });

    expect(same.body).toMatchObject({ moved: 0, cards: 3 });
    expect(sooner.body).toMatchObject({ moved: 3, cards: 3 });
    expect(sooner.body.before).toHaveLength(30);
    expect([sooner.body.before[0], sooner.body.after[0]]).toEqual([0, 3]);
    expect(await dates()).toEqual(before);
    expect((await get()).body.settings.retention).toBe(0.9);
  });

  it.each([[{ retention: 2 }], ['all'], [{ options: { order: 'none' } }]])('refuses %j', async (settings) => {
    expect((await send('post', '/dates/preview', { settings })).status).toBe(400);
  });

  it('moves them to the settings saved, and takes it back once', async () => {
    await haveOldWords();
    const before = await dates();
    await send('patch', '/settings', { retention: 0.97 });

    const { body } = await send('post', '/dates', { reader: signedIn?.id });
    expect(body).toMatchObject({ moved: 3, cards: 3 });
    const after = await dates();
    expect(after.every((card, i) => card.interval_days < (before[i]?.interval_days ?? 0))).toBe(true);
    expect((await send('post', '/dates')).body).toMatchObject({ moved: 0, batch: null });

    // Nobody else's.
    const mine = signedIn;
    signedIn = other;
    expect((await send('post', `/dates/${body.batch}/undo`)).status).toBe(404);
    signedIn = mine;
    expect((await send('post', `/dates/${body.batch}/undo`)).body).toEqual({ cards: 3 });
    expect(await dates()).toEqual(before);
    for (const id of [body.batch, '0', 'x', '99999999999']) {
      expect((await send('post', `/dates/${id}/undo`)).status).toBe(404);
    }
  });
});
