import { request } from '../helpers/http';
import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import type { Application, Request, Response, NextFunction } from 'express';
import { buildApplication } from '@config/application';
import { AdminRoutes } from '@config/routes';
import { setupTestSuite } from '../helpers/setup';
import { seedCoreFixtures, type CoreFixtures } from '../fixtures/core';
import { Feedback } from '@app/models';
import { AuthType, ApiKeyKind, ApiPermission } from '@app/models/ApiPermission';

setupTestSuite();

let app: Application;
let core: CoreFixtures;

function testAuthMiddleware(req: Request, _res: Response, next: NextFunction) {
  const user = req.app.locals.testUser;
  if (user) {
    req.user = user;
    req.auth = {
      type: AuthType.API_KEY,
      apiKey: { kind: ApiKeyKind.SERVICE, permissions: Object.values(ApiPermission) },
    };
  }
  next();
}

beforeAll(async () => {
  core = await seedCoreFixtures();
  app = buildApplication({
    rateLimit: false,
    beforeRoutes: [testAuthMiddleware],
    mountRoutes: (instance) => {
      instance.use('/', AdminRoutes);
    },
  });
});

beforeEach(async () => {
  app.locals.testUser = core.users.kevin;
  await Feedback.clear();
});

async function addFeedback(body: string, extra: Partial<Feedback> = {}) {
  const feedback = Feedback.create({ body, email: 'reader@x.test', pagePath: '/search/猫', locale: 'en' });
  Object.assign(feedback, extra);
  return feedback.save();
}

describe('GET /v1/admin/feedback', () => {
  it('lists open feedback newest first, with the sender account and a replay link', async () => {
    await addFeedback('older', { createdAt: new Date('2026-11-01') });
    await addFeedback('newer', {
      userId: core.users.regular.id,
      posthogSessionId: 'sess-1',
      createdAt: new Date('2026-11-02'),
    });
    await addFeedback('done', { handledAt: new Date() });

    const res = await request(app).get('/v1/admin/feedback');
    expect(res.status).toBe(200);
    expect(res.body.items.map((f: { body: string }) => f.body)).toEqual(['newer', 'older']);
    expect(res.body.total).toBe(2);
    expect(res.body.openCount).toBe(2);
    expect(res.body.items[0]).toMatchObject({ username: 'regular', handledAt: null });
    expect(res.body.items[0].replayUrl).toMatch(/\/replay\/sess-1$/);
    expect(res.body.items[0].replayUrl).not.toContain('.i.posthog.com');
    expect(res.body.items[1].replayUrl).toBeNull();
  });

  it('filters by status and searches the message, address and page', async () => {
    await addFeedback('the player freezes');
    await addFeedback('typo on the about page', { handledAt: new Date() });

    const handled = await request(app).get('/v1/admin/feedback').query({ status: 'handled' });
    expect(handled.body.items.map((f: { body: string }) => f.body)).toEqual(['typo on the about page']);
    expect(handled.body.openCount).toBe(1);

    const all = await request(app).get('/v1/admin/feedback').query({ status: 'all', search: 'FREEZES' });
    expect(all.body.items).toHaveLength(1);
    expect(all.body.total).toBe(1);
  });
});

describe('PATCH /v1/admin/feedback/:feedbackId', () => {
  it('marks feedback handled and reopens it', async () => {
    const feedback = await addFeedback('please add furigana');

    const handled = await request(app).patch(`/v1/admin/feedback/${feedback.id}`).send({ handled: true });
    expect(handled.status).toBe(200);
    expect(handled.body.handledAt).not.toBeNull();

    const reopened = await request(app).patch(`/v1/admin/feedback/${feedback.id}`).send({ handled: false });
    expect(reopened.body.handledAt).toBeNull();
    expect((await Feedback.findOneByOrFail({ id: feedback.id })).handledAt).toBeNull();
  });

  it('keeps the first handled time when marked twice', async () => {
    const first = new Date('2026-11-20T10:00:00Z');
    const feedback = await addFeedback('x', { handledAt: first });
    const res = await request(app).patch(`/v1/admin/feedback/${feedback.id}`).send({ handled: true });
    expect(res.body.handledAt).toBe(first.toISOString());
  });

  it('returns 404 for unknown feedback', async () => {
    const res = await request(app).patch('/v1/admin/feedback/999999999').send({ handled: true });
    expect(res.status).toBe(404);
  });
});
