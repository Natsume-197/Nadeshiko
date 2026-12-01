import { request } from '../helpers/http';
import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import type { Application, Request, Response, NextFunction } from 'express';
import { buildApplication } from '@config/application';
import { AdminRoutes } from '@config/routes';
import { setupTestSuite } from '../helpers/setup';
import { seedCoreFixtures, type CoreFixtures } from '../fixtures/core';
import { AccountQuotaUsage, Feedback, User, UserRoleType } from '@app/models';
import { AuthType, ApiKeyKind, ApiPermission } from '@app/models/ApiPermission';
import { recordAdminAction } from '@app/services/admin/auditLog';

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
  await User.query('DELETE FROM "AdminAuditLog"');
});

async function makeUser(username: string, overrides: Partial<User> = {}): Promise<User> {
  const user = User.create({
    username,
    email: `${username}@nadeshiko.test`,
    isVerified: true,
    isActive: true,
    role: UserRoleType.USER,
    preferences: {},
  });
  Object.assign(user, overrides);
  return user.save();
}

describe('admin audit log', () => {
  it('records admin actions and lists them newest first, filtered by account and action', async () => {
    const target = await makeUser('zz-audit');

    await request(app).patch(`/v1/admin/users/${target.id}/role`).send({ role: 'MOD' }).expect(200);
    await request(app).patch(`/v1/admin/users/${target.id}/quota`).send({ quotaOverride: 20000 }).expect(200);
    const feedback = await Feedback.create({ body: 'hi', email: 'x@x.test' }).save();
    await request(app).patch(`/v1/admin/feedback/${feedback.id}`).send({ handled: true }).expect(200);

    const all = await request(app).get('/v1/admin/audit');
    expect(all.status).toBe(200);
    expect(all.body.items.map((i: { action: string }) => i.action)).toEqual([
      'feedback.handled',
      'user.quota',
      'user.role',
    ]);
    expect(all.body.items[2]).toMatchObject({
      actorId: core.users.kevin.id,
      actorName: 'kevin',
      targetUserId: target.id,
      targetLabel: 'zz-audit@nadeshiko.test',
      details: { from: 'USER', to: 'MOD' },
    });

    const forUser = await request(app).get('/v1/admin/audit').query({ targetUserId: target.id });
    expect(forUser.body.total).toBe(2);

    const userActions = await request(app).get('/v1/admin/audit').query({ action: 'user.' });
    expect(userActions.body.items.map((i: { action: string }) => i.action)).toEqual(['user.quota', 'user.role']);

    const exact = await request(app).get('/v1/admin/audit').query({ action: 'feedback.handled' });
    expect(exact.body.total).toBe(1);
  });

  it('keeps the history of a deleted account', async () => {
    const target = await makeUser('zz-audit-gone');
    await request(app).delete(`/v1/admin/users/${target.id}`).expect(204);

    const res = await request(app).get('/v1/admin/audit').query({ targetUserId: target.id });
    expect(res.body.items).toHaveLength(1);
    expect(res.body.items[0]).toMatchObject({ action: 'user.deleted', targetLabel: 'zz-audit-gone@nadeshiko.test' });
  });

  it('does not fail the request when the audit write fails', async () => {
    await expect(
      recordAdminAction({ actorId: 999999999, action: 'user.role', targetUserId: 1 }),
    ).resolves.toBeUndefined();
  });
});

describe('GET /v1/admin/api-usage', () => {
  it('lists the period heaviest first with each account limit', async () => {
    const heavy = await makeUser('zz-usage-heavy', { quotaOverride: 50000 });
    const light = await makeUser('zz-usage-light');
    const period = 209901;
    await AccountQuotaUsage.save([
      AccountQuotaUsage.create({ userId: light.id, periodYyyymm: period, requestCount: 10 }),
      AccountQuotaUsage.create({ userId: heavy.id, periodYyyymm: period, requestCount: 4000 }),
      AccountQuotaUsage.create({ userId: heavy.id, periodYyyymm: period - 1, requestCount: 7 }),
    ]);

    const res = await request(app).get('/v1/admin/api-usage').query({ period });
    expect(res.status).toBe(200);
    expect(res.body.period).toBe(period);
    expect(res.body.total).toBe(2);
    expect(res.body.totalRequests).toBe(4010);
    expect(res.body.items.map((i: { name: string }) => i.name)).toEqual(['zz-usage-heavy', 'zz-usage-light']);
    expect(res.body.items[0]).toMatchObject({
      monthlyQuotaLimit: 50000,
      quotaSource: 'override',
      quotaOverride: 50000,
    });
    expect(res.body.periods.slice(0, 2)).toEqual([period, period - 1]);
  });
});

describe('GET /v1/admin/dictionaries', () => {
  it('sums storage, ranks accounts and lists failed or stalled imports', async () => {
    const owner = await makeUser('zz-dict-owner');
    const insert = (title: string, status: string, sqlite: number, extra = '') =>
      User.query(
        `INSERT INTO "UserDictionaryArtifact" (sha256, storage_key, title, revision, zip_bytes, sqlite_bytes, status${
          extra ? ', error_message, created_at' : ''
        })
         VALUES ($1, $1, $2, 'r1', 1000, $3, $4${extra ? ", 'broken zip', now() - interval '2 hours'" : ''})
         RETURNING id`,
        [`${title}`.padEnd(64, '0').slice(0, 64), title, sqlite, status],
      );
    const [ready] = await insert('zzready', 'ready', 5000);
    await insert('zzfailed', 'failed', 0, 'x');
    await User.query(`INSERT INTO "UserDictionary" (user_id, artifact_id) VALUES ($1, $2)`, [owner.id, ready.id]);

    const res = await request(app).get('/v1/admin/dictionaries');
    expect(res.status).toBe(200);
    expect(res.body.artifacts.ready).toBeGreaterThanOrEqual(1);
    expect(res.body.artifacts.failed).toBeGreaterThanOrEqual(1);
    expect(res.body.problems.some((p: { title: string; errorMessage: string }) => p.title === 'zzfailed')).toBe(true);
    const top = res.body.topAccounts.find((a: { userId: number }) => a.userId === owner.id);
    expect(top).toMatchObject({ dictionaries: 1, indexedBytes: 5000 });
  });
});
