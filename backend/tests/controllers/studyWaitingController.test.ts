import { beforeEach, expect, it, vi } from 'vitest';
import type { User } from '@app/models';
import { seedCoreFixtures } from '../fixtures/core';
import { request } from '../helpers/http';
import { useRawQueriesAgainstTestDb } from '../helpers/rawQuery';
import { setupTestSuite, TestDataSource } from '../helpers/setup';
import { DAY, knew, seedWords, TABERU } from '../helpers/studyFixtures';

import { AppDataSource } from '@config/database';
import { buildApplication } from '@config/application';
import { router } from '@config/routes';
import { AuthType } from '@app/models/ApiPermission';
import { saveReviews } from '@app/services/study/reviews';

setupTestSuite();
useRawQueriesAgainstTestDb();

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
const get = (path = '/waiting') => request(app).get(`/v1/user/study${path}`);

beforeEach(async () => {
  vi.spyOn(AppDataSource, 'transaction').mockImplementation(((run: Parameters<typeof TestDataSource.transaction>[0]) =>
    TestDataSource.transaction(run as never)) as never);
  signedIn = (await seedCoreFixtures()).users.regular;
  await seedWords([TABERU]);
});

it('needs a session', async () => {
  signedIn = null;
  expect((await get()).status).toBe(401);
});

it('is nothing for a reader who does not study', async () => {
  expect((await get()).body).toEqual({ waiting: null });
});

it('says the same as the start page', async () => {
  const reader = signedIn as User;
  await saveReviews(TestDataSource, reader.id, [knew(TABERU, Date.now() - 9 * DAY)]);
  await TestDataSource.query(
    `UPDATE "StudyCard" SET state = 2, due_at = now() - interval '1 hour' WHERE user_id = $1`,
    [reader.id],
  );
  const { summary } = (await get('')).body;
  expect(summary.minutes).toBeGreaterThan(0);
  expect((await get()).body.waiting).toEqual({
    minutes: summary.minutes,
    due: 1,
    fresh: 0,
    done: summary.today.words,
  });
});
