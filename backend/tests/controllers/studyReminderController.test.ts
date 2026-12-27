import { IsNull } from 'typeorm';
import { beforeEach, expect, it, vi } from 'vitest';
import { Notification, User } from '@app/models';
import { buildApplication } from '@config/application';
import { router } from '@config/routes';
import { AuthType } from '@app/models/ApiPermission';
import { getCachedUser, setCachedUser } from '@app/middleware/authCacheStore';
import { acceptsProductEmails, setProductEmailCategory } from '@app/services/email/unsubscribe';
import { saveReviews } from '@app/services/study/reviews';
import { seedCoreFixtures } from '../fixtures/core';
import { request } from '../helpers/http';
import { useRawQueriesAgainstTestDb } from '../helpers/rawQuery';
import { setupTestSuite, TestDataSource } from '../helpers/setup';
import { knew, seedWords, TABERU } from '../helpers/studyFixtures';

const search = vi.hoisted(() => vi.fn());
vi.mock('@config/elasticsearch', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@config/elasticsearch')>()),
  client: { search },
}));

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
const PATH = '/v1/user/study/reminder';

beforeEach(async () => {
  signedIn = (await seedCoreFixtures()).users.regular;
});

it('says how the reminder stands, and turns its email on and off where the notification settings keep it', async () => {
  const off = { site: true, email: false, emails: true, quiet: false };
  expect((await request(app).get(PATH)).body).toEqual(off);

  expect((await request(app).patch(PATH).send({ email: true })).body).toEqual({ ...off, email: true });
  const { preferences } = await User.findOneByOrFail({ id: signedIn?.id });
  expect(acceptsProductEmails(preferences, 'study')).toBe(true);
  expect((await request(app).patch(PATH).send({ email: false })).body).toEqual(off);
});

it('leaves no old copy of the account behind, whoever changes it from an email', async () => {
  setCachedUser(signedIn as User);
  await setProductEmailCategory(signedIn?.id ?? 0, 'study', false);
  expect(getCachedUser(signedIn?.id ?? 0)).toBeNull();
});

it('takes the notice out of the bell once the reader has studied, and no other', async () => {
  search.mockResolvedValue({ aggregations: {} });
  await seedWords([TABERU]);
  const userId = signedIn?.id ?? 0;
  for (const kind of ['study-reminder', 'report-resolved'] as const) {
    await Notification.create({ userId, kind, payload: {}, groupKey: kind, groupCount: 1 }).save();
  }
  const finish = async () => {
    expect((await request(app).post('/v1/user/study/finish').send({})).status).toBe(200);
    const left = await Notification.find({ where: { userId, readAt: IsNull() } });
    return left.map((notice) => notice.kind).sort();
  };

  expect(await finish()).toEqual(['report-resolved', 'study-reminder']);
  await saveReviews(TestDataSource, userId, [knew(TABERU, Date.now())]);
  expect(await finish()).toEqual(['report-resolved']);
});

it('refuses what is not a yes or a no, another account, and a visitor', async () => {
  expect((await request(app).patch(PATH).send({ email: 'yes' })).status).toBe(400);
  expect((await request(app).patch(PATH).send({ email: true, reader: 999_999 })).status).toBe(403);
  signedIn = null;
  expect((await request(app).get(PATH)).status).toBe(401);
  expect((await request(app).patch(PATH).send({ email: true })).status).toBe(401);
});
