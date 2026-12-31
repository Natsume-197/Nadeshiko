import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { User } from '@app/models';
import { buildApplication } from '@config/application';
import { router } from '@config/routes';
import { AuthType } from '@app/models/ApiPermission';
import { updateStudySettings } from '@app/services/study/settings';
import { STUDY_MEMORY_QUEUE } from '@app/workers/queueNames';
import { seedCoreFixtures } from '../fixtures/core';
import { request } from '../helpers/http';
import { useRawQueriesAgainstTestDb } from '../helpers/rawQuery';
import { setupTestSuite, TestDataSource } from '../helpers/setup';

const send = vi.hoisted(() => vi.fn());
vi.mock('@app/workers/pgBossClient', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@app/workers/pgBossClient')>()),
  getPgBoss: () => ({ send }),
}));

setupTestSuite();
useRawQueriesAgainstTestDb();

const PATH = '/v1/user/study/memory';
let reader: User;
const app = buildApplication({
  rateLimit: false,
  beforeRoutes: [
    (req, _res, next) => {
      req.user = reader;
      req.auth = { type: AuthType.SESSION } as never;
      next();
    },
  ],
  mountRoutes: (instance) => {
    instance.use('/', router);
  },
});

/** Answers of the reader, all to the same card. */
async function answer(count: number): Promise<void> {
  await TestDataSource.query(
    `WITH card AS (
       INSERT INTO "StudyCard" (user_id, word_id, reading, added_from) VALUES ($1, 1, 'よみ', 'list') RETURNING id
     )
     INSERT INTO "StudyReview" (user_id, client_id, card_id, reviewed_at, interval, rating, state_before)
     SELECT $1, gen_random_uuid(), card.id, now(), 1, 3, 2 FROM card, generate_series(1, $2::int)`,
    [reader.id, count],
  );
}

describe('dates that fit the memory of a reader', () => {
  beforeEach(async () => {
    send.mockReset().mockResolvedValue('1');
    reader = (await seedCoreFixtures()).users.regular;
    await updateStudySettings(TestDataSource, reader.id, {});
  });

  it('are worked out when they ask for it, once, new answers since the last time or not', async () => {
    await answer(400);
    await TestDataSource.query('UPDATE "StudySettings" SET weights_reviews = 400');
    expect((await request(app).get(PATH)).body).toEqual({ answers: 400, asked: false });

    for (let time = 0; time < 2; time++) {
      const { status, body } = await request(app).post(PATH).send({ reader: reader.id });
      expect([status, body]).toEqual([200, { answers: 400, asked: true }]);
    }
    expect(send).toHaveBeenCalledExactlyOnceWith(STUDY_MEMORY_QUEUE, {});
    expect((await request(app).get(PATH)).body).toEqual({ answers: 400, asked: true });
  });

  it('are not with few answers', async () => {
    await answer(399);

    expect((await request(app).post(PATH).send({ reader: reader.id })).body).toEqual({ answers: 399, asked: false });
    expect(send).not.toHaveBeenCalled();
  });

  it("are nobody's to ask for in the name of another", async () => {
    await answer(400);
    expect(
      (
        await request(app)
          .post(PATH)
          .send({ reader: reader.id + 1 })
      ).status,
    ).toBe(403);
  });

  it('leave nobody waiting when there is no one to do it', async () => {
    await answer(400);
    send.mockRejectedValue(new Error('no queue'));

    expect((await request(app).post(PATH).send({ reader: reader.id })).status).toBe(500);
    expect((await request(app).get(PATH)).body).toEqual({ answers: 400, asked: false });
  });
});
