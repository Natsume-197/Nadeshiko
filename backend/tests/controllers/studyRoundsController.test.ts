import { beforeEach, expect, it, vi } from 'vitest';
import type { User } from '@app/models';
import { AppDataSource } from '@config/database';
import { buildApplication } from '@config/application';
import { router } from '@config/routes';
import { AuthType } from '@app/models/ApiPermission';
import { seedCoreFixtures } from '../fixtures/core';
import { request } from '../helpers/http';
import { useRawQueriesAgainstTestDb } from '../helpers/rawQuery';
import { setupTestSuite, TestDataSource } from '../helpers/setup';

const search = vi.hoisted(() => vi.fn());
vi.mock('@config/elasticsearch', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@config/elasticsearch')>()),
  client: { search },
}));

setupTestSuite();
useRawQueriesAgainstTestDb();

let signedIn: User;
const app = buildApplication({
  rateLimit: false,
  beforeRoutes: [
    (req, _res, next) => {
      req.user = signedIn;
      req.auth = { type: AuthType.SESSION } as never;
      next();
    },
  ],
  mountRoutes: (instance) => {
    instance.use('/', router);
  },
});
const PATH = '/v1/user/study/rounds';
const ASKED = { minutes: 60, every: 30, cards: null, late: 'carry' };

beforeEach(async () => {
  vi.spyOn(AppDataSource, 'transaction').mockImplementation(((run: Parameters<typeof TestDataSource.transaction>[0]) =>
    TestDataSource.transaction(run as never)) as never);
  search.mockReset().mockResolvedValue({ aggregations: {} });
  signedIn = (await seedCoreFixtures()).users.regular;
});

it('begins the rounds of today, says how they go and ends them', async () => {
  const before = await request(app).get(PATH);
  expect(before.body).toMatchObject({ rounds: null, times: [], left: 0, last: null });

  const begun = await request(app)
    .post(PATH)
    .send({ ...ASKED, reader: signedIn.id });
  expect(begun.body).toMatchObject({ rounds: { every: 30, cards: null, late: 'carry', extra: null }, times: [] });
  expect((await request(app).get(PATH)).body.rounds).toEqual(begun.body.rounds);
  // There is time left.
  expect((await request(app).post(`${PATH}/more`).send({ minutes: 60 })).status).toBe(400);

  expect((await request(app).delete(PATH).send({ reader: signedIn.id })).status).toBe(204);
  expect((await request(app).get(PATH)).body.rounds).toBeNull();
});

it.each([
  ['no time', { minutes: 0 }],
  ['part of a minute', { every: 7.5 }],
  ['more cards than there can be', { cards: 100_000 }],
  ['another way to be late', { late: 'never' }],
])('refuses %s', async (_, change) => {
  expect(
    (
      await request(app)
        .post(PATH)
        .send({ ...ASKED, ...change })
    ).status,
  ).toBe(400);
});

it('takes nothing from the page of another account', async () => {
  expect(
    (
      await request(app)
        .post(PATH)
        .send({ ...ASKED, reader: signedIn.id + 1 })
    ).status,
  ).toBe(403);
});
