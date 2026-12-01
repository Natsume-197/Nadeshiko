import { request } from '../helpers/http';
import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import type { Application, Request, Response, NextFunction } from 'express';
import { buildApplication } from '@config/application';
import { AdminRoutes } from '@config/routes';
import { setupTestSuite } from '../helpers/setup';
import { seedCoreFixtures, type CoreFixtures } from '../fixtures/core';
import { PatreonConnection, User, UserRoleType } from '@app/models';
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

beforeEach(() => {
  app.locals.testUser = core.users.kevin;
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

async function addSession(userId: number, token: string) {
  await User.query(
    `INSERT INTO session (token, user_id, expires_at, created_at, updated_at, user_agent, country)
     VALUES ($1, $2, now() + interval '1 day', now(), now(), 'Mozilla/5.0', 'CO')`,
    [token, userId],
  );
}

async function sessionCount(userId: number): Promise<number> {
  const [{ count }] = await User.query('SELECT COUNT(*)::int AS count FROM session WHERE user_id = $1', [userId]);
  return count;
}

const names = (body: { users: { name: string }[] }) => body.users.map((u) => u.name);

describe('GET /v1/admin/users-with-providers filters', () => {
  it('filters by role, ban state and quota override, and sorts by name', async () => {
    await makeUser('zz-filter-mod', { role: UserRoleType.MOD });
    await makeUser('zz-filter-banned', { banned: true });
    await makeUser('zz-filter-lapsed', { banned: true, banExpires: new Date(Date.now() - 60_000) });
    await makeUser('zz-filter-override', { quotaOverride: 20000 });

    const list = (query: Record<string, string>) =>
      request(app)
        .get('/v1/admin/users-with-providers')
        .query({ search: 'zz-filter', ...query });

    const mods = await list({ role: 'MOD' });
    expect(mods.status).toBe(200);
    expect(names(mods.body)).toEqual(['zz-filter-mod']);

    const banned = await list({ status: 'banned' });
    expect(names(banned.body)).toEqual(['zz-filter-banned']);
    expect(banned.body.total).toBe(1);

    const active = await list({ status: 'active', sort: 'name', order: 'asc' });
    expect(names(active.body)).toEqual(['zz-filter-lapsed', 'zz-filter-mod', 'zz-filter-override']);

    const overrides = await list({ segment: 'overrides' });
    expect(overrides.body.users).toHaveLength(1);
    expect(overrides.body.users[0]).toMatchObject({ name: 'zz-filter-override', quotaOverride: 20000 });

    const sorted = await list({ sort: 'name', order: 'asc' });
    expect(names(sorted.body)).toEqual(['zz-filter-banned', 'zz-filter-lapsed', 'zz-filter-mod', 'zz-filter-override']);
  });

  it('filters active patrons', async () => {
    const patron = await makeUser('zz-patron-yes');
    await makeUser('zz-patron-no');
    await PatreonConnection.save(
      PatreonConnection.create({
        userId: patron.id,
        patreonUserId: 'p-zz-1',
        accessTokenCiphertext: 'x',
        refreshTokenCiphertext: 'x',
        accessTokenExpiresAt: new Date(Date.now() + 86_400_000),
        patronStatus: 'active_patron',
        entitledAmountCents: 500,
        entitledTierIds: ['t1'],
        membershipCheckedAt: new Date(),
      }),
    );

    const res = await request(app)
      .get('/v1/admin/users-with-providers')
      .query({ search: 'zz-patron', segment: 'patrons' });
    expect(res.status).toBe(200);
    expect(res.body.users).toHaveLength(1);
    expect(res.body.users[0]).toMatchObject({ name: 'zz-patron-yes', isPatron: true });
  });
});

describe('GET /v1/admin/users/:userId', () => {
  it('returns the account with quota, sessions and counts', async () => {
    const user = await makeUser('zz-detail', { signupCountry: 'JP' });
    await addSession(user.id, 'zz-detail-token');

    const res = await request(app).get(`/v1/admin/users/${user.id}`);
    expect(res.status).toBe(200);
    expect(res.body.user).toMatchObject({ id: user.id, name: 'zz-detail', isPatron: false });
    expect(res.body.signupCountry).toBe('JP');
    expect(res.body.quota.userId).toBe(user.id);
    expect(res.body.patreon).toBeNull();
    expect(res.body.sessions).toHaveLength(1);
    expect(res.body.sessions[0]).toMatchObject({ country: 'CO', impersonated: false });
    expect(res.body.counts).toEqual({ reports: 0, requests: 0, feedback: 0, collections: 0, apiKeys: 0 });
  });

  it('returns 404 for an unknown account', async () => {
    const res = await request(app).get('/v1/admin/users/999999999');
    expect(res.status).toBe(404);
  });
});

describe('PATCH /v1/admin/users/:userId/role', () => {
  it('changes the role', async () => {
    const user = await makeUser('zz-role');
    const res = await request(app).patch(`/v1/admin/users/${user.id}/role`).send({ role: 'MOD' });
    expect(res.status).toBe(200);
    expect(res.body.role).toBe('MOD');
    expect((await User.findOneByOrFail({ id: user.id })).role).toBe(UserRoleType.MOD);
  });

  it('refuses the caller own account', async () => {
    const res = await request(app).patch(`/v1/admin/users/${core.users.kevin.id}/role`).send({ role: 'USER' });
    expect(res.status).toBe(400);
  });
});

describe('DELETE /v1/admin/users/:userId/sessions', () => {
  it('deletes every session of the account', async () => {
    const user = await makeUser('zz-sessions');
    await addSession(user.id, 'zz-s-1');
    await addSession(user.id, 'zz-s-2');

    const res = await request(app).delete(`/v1/admin/users/${user.id}/sessions`);
    expect(res.status).toBe(200);
    expect(res.body.revoked).toBe(2);
    expect(await sessionCount(user.id)).toBe(0);
  });
});

describe('DELETE /v1/admin/users/:userId', () => {
  it('deletes the account and its sessions', async () => {
    const user = await makeUser('zz-delete');
    await addSession(user.id, 'zz-delete-token');

    const res = await request(app).delete(`/v1/admin/users/${user.id}`);
    expect(res.status).toBe(204);
    expect(await User.findOneBy({ id: user.id })).toBeNull();
    expect(await sessionCount(user.id)).toBe(0);
  });

  it('refuses the caller own account and admin accounts', async () => {
    expect((await request(app).delete(`/v1/admin/users/${core.users.kevin.id}`)).status).toBe(400);
    expect((await request(app).delete(`/v1/admin/users/${core.users.david.id}`)).status).toBe(400);
  });
});
