import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { User } from '@app/models';
import { seedCoreFixtures } from '../fixtures/core';
import { request } from '../helpers/http';
import { useRawQueriesAgainstTestDb } from '../helpers/rawQuery';
import { setupTestSuite, TestDataSource } from '../helpers/setup';
import { failed, keyOf, knew, MINUTE, NOMU, seedDeck, seedWords, TABERU } from '../helpers/studyFixtures';

const { requestStudyVocabulary } = vi.hoisted(() => ({ requestStudyVocabulary: vi.fn() }));
vi.mock('@app/workers/studyVocabularyQueue', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@app/workers/studyVocabularyQueue')>()),
  requestStudyVocabulary,
}));

import { AppDataSource } from '@config/database';
import { buildApplication } from '@config/application';
import { router } from '@config/routes';
import { AuthType } from '@app/models/ApiPermission';
import { studyWeekday } from '@brigadasos/nadeshiko-shared/studyDay';
import { saveReviews } from '@app/services/study/reviews';
import { updateStudySettings } from '@app/services/study/settings';

setupTestSuite();
useRawQueriesAgainstTestDb();

let users: Awaited<ReturnType<typeof seedCoreFixtures>>['users'];
let signedIn: User | null;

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

const get = (path = '', query: Record<string, unknown> = {}) =>
  request(app).get(`/v1/user/study/stats${path}`).query(query);

beforeEach(async () => {
  vi.spyOn(AppDataSource, 'transaction').mockImplementation(((run: Parameters<typeof TestDataSource.transaction>[0]) =>
    TestDataSource.transaction(run as never)) as never);
  requestStudyVocabulary.mockReset().mockResolvedValue(undefined);
  users = (await seedCoreFixtures()).users;
  signedIn = users.regular;
  await seedWords([TABERU, NOMU]);
  const now = Date.now();
  await saveReviews(TestDataSource, users.regular.id, [knew(TABERU, now - 2 * MINUTE), failed(NOMU, now - MINUTE)]);
});

describe('statistics', () => {
  it('need a session, and are never kept by a cache', async () => {
    expect((await get()).headers['cache-control']).toBe('no-store');

    signedIn = null;

    for (const path of ['', '/cards', '/history', '/calendar', '/known', '/answers']) {
      expect((await get(path)).status).toBe(401);
    }
  });

  it('are those of the reader who asks, for the range they ask', async () => {
    const mine = await get('', { days: 90 });
    expect(mine.status).toBe(200);
    expect(mine.body).toMatchObject({ range: 90, span: 3, studied: 1, timed: { answers: 2, minutes: 0.13 } });
    expect(mine.body.points).toHaveLength(30);
    expect(mine.body.points.at(-1)).toMatchObject({ answers: { learning: 2 }, minutes: { learning: 0.13 } });
    expect((await get('/cards')).body).toMatchObject({ counts: { learning: 1, young: 1 }, added: [[0, 2]] });
    expect((await get('/history')).body).toMatchObject({ streak: 1, today: { answers: 2, seconds: 8, again: 1 } });

    signedIn = users.david;

    const theirs = await get();
    expect(theirs.body.points).toHaveLength(30);
    expect(theirs.body).toMatchObject({ range: 30, studied: 0 });
    expect((await get('/cards')).body).toMatchObject({ counts: { learning: 0 }, added: [] });
    expect((await get('/history')).body).toMatchObject({ since: null, days: [], today: { answers: 0 } });
  });

  it.each(['', '/cards', '/history', '/calendar'])('go by the clock of the device: %s', async (path) => {
    // 25 hours apart, so it is never the same day in both.
    const east = await get(path, { timeZone: 'Pacific/Kiritimati' });
    const west = await get(path, { timeZone: 'Pacific/Pago_Pago' });

    expect(east.body.day).toBeGreaterThan(west.body.day);
  });

  it('can be of one deck', async () => {
    const { deck } = await seedDeck(users.regular.id);
    await TestDataSource.query(`UPDATE "StudyCard" SET deck_id = $2 WHERE user_id = $1 AND word_id = $3`, [
      users.regular.id,
      deck,
      TABERU.id,
    ]);
    const { deck: empty } = await seedDeck(users.regular.id);
    const of = async (query: { deck: number }) => {
      const answers = await get('/answers', query);
      return [
        (await get('', query)).body.timed.answers,
        (await get('/cards', query)).body.counts.young,
        (await get('/history', query)).body.today.answers,
        (await get('/known', query)).body.points.length,
        answers.body.answers.map(({ key }: { key: string }) => key),
      ];
    };

    expect(await of({ deck })).toEqual([1, 1, 1, 31, [keyOf(TABERU)]]);
    expect(await of({ deck: empty })).toEqual([0, 0, 0, 31, []]);
    // Of another reader there is nothing to see.
    signedIn = users.david;
    expect(await of({ deck })).toEqual([0, 0, 0, 31, []]);
  });

  it.each(['mine', '1.5', '-1', '1 OR true', ''])('refuse the deck "%s"', async (deck) => {
    for (const path of ['', '/cards', '/history', '/known', '/answers']) {
      expect((await get(path, { deck })).status).toBe(400);
    }
  });

  it('give the words known from the day before the range on', async () => {
    const { status, body } = await get('/known', { days: 30 });

    expect(status).toBe(200);
    expect(body.points).toHaveLength(31);
    expect(body.points.at(-1).known).toBe(0);
  });

  it('go back to the first answer when asked for everything', async () => {
    const [stats, known] = [await get('', { days: 'all' }), await get('/known', { days: 'all' })];

    expect(stats.body).toMatchObject({ range: 'all', span: 1, studied: 1, points: [{ answers: { learning: 2 } }] });
    expect(known.body).toMatchObject({ range: 'all', span: 1, points: [{ known: 0 }, { known: 0 }] });
  });

  it.each(['28', '-1', 'everything'])('refuse a range of %s days', async (days) => {
    expect((await get('', { days })).status).toBe(400);
    expect((await get('/known', { days })).status).toBe(400);
  });
});

describe('the latest answers', () => {
  it('come a page at a time', async () => {
    const first = await get('/answers', { limit: 1 });
    expect(first.body).toMatchObject({ more: true, answers: [{ key: keyOf(NOMU), rating: 1, meaning: 'to drink' }] });

    const before = first.body.answers[0].id;
    const second = await get('/answers', { limit: 1, before });
    expect(second.body).toMatchObject({ more: false, answers: [{ key: keyOf(TABERU), rating: 3 }] });

    signedIn = users.david;

    expect((await get('/answers', { before })).body).toEqual({
      ...{ answers: [], more: false, days: [] },
      today: expect.any(Number),
    });
  });

  it('refuse what is not an answer or a number', async () => {
    expect((await get('/answers', { before: 'the-last-one' })).status).toBe(400);
    expect((await get('/answers', { limit: 'many' })).status).toBe(400);
    expect((await get('/answers', { until: 'yesterday' })).status).toBe(400);
  });

  it('are only the ones that are asked for', async () => {
    const found = async (query: Record<string, unknown>) =>
      (await get('/answers', query)).body.answers.map(({ key }: { key: string }) => key);

    expect(await found({ failed: 1 })).toEqual([keyOf(NOMU)]);
    expect(await found({ q: 'taberu', kana: 'たべる' })).toEqual([keyOf(TABERU)]);
    expect(await found({ until: 1 })).toEqual([]);
  });
});

describe('GET /v1/user/study/stats/calendar', () => {
  beforeEach(() => TestDataSource.query(`DELETE FROM "StudyCard" WHERE user_id = $1`, [users.regular.id]));

  it('has the days with answers and the ones to come', async () => {
    const now = Date.now();
    const empty = await get('/calendar');
    expect(empty.status).toBe(200);
    expect(empty.body).toMatchObject({ since: null, streak: 0, days: [] });

    await saveReviews(TestDataSource, users.regular.id, [
      knew(TABERU, now - 20 * 86_400_000),
      knew(NOMU, now - MINUTE),
      failed(TABERU, now),
    ]);
    const { body } = await get('/calendar', { timeZone: 'UTC' });
    expect(body.days).toEqual([
      [body.since, 1],
      [body.day, 2],
    ]);
    expect(body.streak).toBe(1);
    expect(body.day - body.since).toBe(20);
    expect(body.coming).toHaveLength(30);
    expect(body.coming.reduce((sum: number, { due }: { due: number }) => sum + due, 0)).toBe(2);
  });

  it('is of the last year only', async () => {
    const now = Date.now();
    await saveReviews(TestDataSource, users.regular.id, [knew(NOMU, now - 500 * 86_400_000), knew(NOMU, now)]);
    const { body } = await get('/calendar');
    expect(body.days).toEqual([[body.day, 1]]);
    expect(body.day - body.since).toBe(500);
  });

  describe('days in a row', () => {
    const DAY_MS = 86_400_000;
    /** Answers `days` ago, each at the same hour. */
    const answer = (days: number[]) =>
      saveReviews(
        TestDataSource,
        users.regular.id,
        days.map((ago) => knew(NOMU, Date.now() - ago * DAY_MS)),
      );
    const streak = async () => (await get('/calendar', { timeZone: 'UTC' })).body.streak;

    it('go up to yesterday while today has none', async () => {
      await answer([4, 2, 1]);
      expect(await streak()).toBe(2);
      await answer([0]);
      expect(await streak()).toBe(3);
    });

    it('are broken by a day without any', async () => {
      await answer([5, 4, 3, 2]);
      expect(await streak()).toBe(0);
    });

    it('pass over the days of rest', async () => {
      const today = (await get('/calendar', { timeZone: 'UTC' })).body.day;
      const weekdayLoad = Array.from({ length: 7 }, (_, weekday) => (weekday === studyWeekday(today - 1) ? 0 : 1));
      await updateStudySettings(TestDataSource, users.regular.id, { options: { weekdayLoad } });
      await answer([3, 2]);
      expect(await streak()).toBe(2);
      await updateStudySettings(TestDataSource, users.regular.id, { options: { weekdayLoad: [1, 1, 1, 1, 1, 1, 1] } });
      expect(await streak()).toBe(0);
    });

    it('go on before the first day of the calendar', async () => {
      await answer(Array.from({ length: 400 }, (_, ago) => ago));
      expect(await streak()).toBe(400);
    });
  });
});
