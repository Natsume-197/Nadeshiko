import type { Application, NextFunction, Request, Response } from 'express';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ContentRequest,
  ContentRequestBoost,
  ContentRequestStatus,
  ContentRequestVote,
  Media,
  MediaExternalId,
  Notification,
  ExternalSourceType,
  PatreonConnection,
  Tier,
  User,
} from '@app/models';
import { ApiKeyKind, ApiPermission, AuthType } from '@app/models/ApiPermission';
import * as emailQueueModule from '@app/workers/emailQueue';
import type { EmailJobData } from '@app/workers/emailQueue';
import { buildApplication } from '@config/application';
import { AdminRoutes, RequestsRoutes } from '@config/routes';
import { seedCoreFixtures, type CoreFixtures } from '../fixtures/core';
import { loadFixtures } from '../fixtures/loader';
import { request } from '../helpers/http';
import { setupTestSuite } from '../helpers/setup';

setupTestSuite();

let app: Application;
let core: CoreFixtures;
let emails: { data: EmailJobData; key?: string }[];

function testAuthMiddleware(req: Request, _res: Response, next: NextFunction) {
  const user = req.app.locals.testUser;
  if (user) {
    req.user = user;
    req.auth = {
      type: AuthType.API_KEY,
      apiKey: {
        kind: ApiKeyKind.SERVICE,
        permissions: Object.values(ApiPermission),
      },
    };
  }
  next();
}

/** Answer metadata lookups from a table instead of the network. */
function mockFetch(byHost: Record<string, unknown>) {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    const body = byHost[url.hostname];
    if (body === undefined) return new Response('not found', { status: 404 });
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status: 200 });
  });
}

const ANILIST = {
  'graphql.anilist.co': {
    data: {
      Media: {
        title: { english: 'Frieren', romaji: 'Sousou no Frieren' },
        coverImage: {
          extraLarge: 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/x.jpg',
        },
        siteUrl: 'https://anilist.co/anime/154587',
      },
    },
  },
};

function anilistWith(episodes: number | null, status: string) {
  return {
    'graphql.anilist.co': {
      data: { Media: { ...ANILIST['graphql.anilist.co'].data.Media, episodes, status } },
    },
  };
}

/** The fixture show, published with `episodes` episodes and the AniList id the Frieren links carry. */
async function publishedTitle(episodes: number): Promise<Media> {
  const { media } = await loadFixtures(['singleMedia']);
  const published = Object.values(media)[0]!;
  published.episodeCount = episodes;
  await published.save();
  await MediaExternalId.save({
    mediaId: published.id,
    source: ExternalSourceType.ANILIST,
    externalId: '154587',
  });
  return published;
}

async function makeUser(name: string): Promise<User> {
  return User.create({
    username: name,
    email: `${name}-${Date.now()}-${Math.random().toString(36).slice(2)}@nadeshiko.test`,
    isVerified: true,
    isActive: true,
    preferences: {},
  }).save();
}

async function makePatron(user: User, patreonTierId: string): Promise<void> {
  await PatreonConnection.create({
    userId: user.id,
    patreonUserId: `p-${user.id}`,
    accessTokenCiphertext: 'x',
    refreshTokenCiphertext: 'x',
    accessTokenExpiresAt: new Date(Date.now() + 3_600_000),
    patronStatus: 'active_patron',
    entitledAmountCents: 500,
    entitledTierIds: [patreonTierId],
    membershipCheckedAt: new Date(),
  }).save();
}

beforeAll(async () => {
  // The responses do not wait for the notices. Written for real, one can land after its test was rolled back and stay
  // in the database for the files that come next.
  Notification.prototype.save = async function (this: Notification) {
    return this;
  };
  core = await seedCoreFixtures();
  app = buildApplication({
    rateLimit: false,
    beforeRoutes: [testAuthMiddleware],
    mountRoutes: (instance) => {
      instance.use('/', RequestsRoutes);
      instance.use('/', AdminRoutes);
    },
  });
});

beforeEach(async () => {
  app.locals.testUser = core.users.regular;
  emails = [];
  vi.spyOn(emailQueueModule, 'sendEmailJob').mockImplementation(async (data, key) => {
    emails.push({ data, key });
    return 'job';
  });
  await ContentRequest.query('DELETE FROM "ContentRequest"');
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('filing a request', () => {
  it('creates a request with metadata from the link and counts the requester as its first vote', async () => {
    mockFetch(ANILIST);
    const res = await request(app).post('/v1/requests').send({
      sourceUrl: 'https://anilist.co/anime/154587',
      note: 'Season 1 please',
    });

    expect(res.status).toBe(201);
    expect(res.body.outcome).toBe('created');
    expect(res.body.request).toMatchObject({
      category: 'ANIME',
      kind: 'NEW',
      status: 'OPEN',
      title: 'Frieren',
      note: 'Season 1 please',
      coverUrl: 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/x.jpg',
      voteCount: 1,
      boostCount: 0,
      score: 1,
    });
    expect(res.body.request).not.toHaveProperty('requester');
  });

  it('turns a second request for the same title into a vote', async () => {
    mockFetch(ANILIST);
    await request(app).post('/v1/requests').send({ sourceUrl: 'https://anilist.co/anime/154587' });

    app.locals.testUser = await makeUser('second');
    const res = await request(app).post('/v1/requests').send({ sourceUrl: 'https://anilist.co/anime/154587/Frieren' });
    expect(res.status).toBe(200);
    expect(res.body.outcome).toBe('voted');
    expect(res.body.request.voteCount).toBe(2);
    expect(await ContentRequest.count()).toBe(1);

    const again = await request(app).post('/v1/requests').send({ sourceUrl: 'https://anilist.co/anime/154587' });
    expect(again.body.outcome).toBe('already_voted');
    expect(again.body.request.voteCount).toBe(2);
  });

  it('votes on an existing MAL request when a second reader submits the matching AniList URL', async () => {
    mockFetch({
      'graphql.anilist.co': {
        data: {
          Media: {
            id: 195515,
            idMal: 61211,
            title: { english: 'The Apothecary Diaries Season 3', romaji: 'Kusuriya no Hitorigoto 3rd Season' },
            coverImage: { extraLarge: 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/x.jpg' },
            siteUrl: 'https://anilist.co/anime/195515',
          },
        },
      },
    });
    const first = await request(app)
      .post('/v1/requests')
      .send({ sourceUrl: 'https://myanimelist.net/anime/61211/Kusuriya_no_Hitorigoto_3rd_Season' });
    expect(first.status).toBe(201);

    app.locals.testUser = await makeUser('second-anilist');
    const preview = await request(app)
      .post('/v1/requests/preview')
      .send({ sourceUrl: 'https://anilist.co/anime/195515' });
    expect(preview.status).toBe(200);
    expect(preview.body.activeRequestId).toBe(first.body.request.id);

    const second = await request(app).post('/v1/requests').send({ sourceUrl: 'https://anilist.co/anime/195515' });
    expect(second.status).toBe(200);
    expect(second.body.outcome).toBe('voted');
    expect(second.body.request.id).toBe(first.body.request.id);
    expect(second.body.request.voteCount).toBe(2);
    expect(await ContentRequest.count()).toBe(1);
  });

  it('files a request for a title already on Nadeshiko as an UPDATE for it, saying what is missing', async () => {
    mockFetch(ANILIST);
    const published = await publishedTitle(12);

    const res = await request(app)
      .post('/v1/requests')
      .send({ sourceUrl: 'https://anilist.co/anime/154587', note: 'Episodes 13-28' });
    expect(res.status).toBe(201);
    expect(res.body.request).toMatchObject({
      kind: 'UPDATE',
      note: 'Episodes 13-28',
      media: { id: published.publicId },
    });
  });

  it('needs a note for a title already on Nadeshiko', async () => {
    mockFetch(anilistWith(28, 'FINISHED'));
    await publishedTitle(12);

    const res = await request(app).post('/v1/requests').send({ sourceUrl: 'https://anilist.co/anime/154587' });
    expect(res.status).toBe(400);
    expect(await ContentRequest.count()).toBe(0);
  });

  it('refuses a title Nadeshiko already holds in full', async () => {
    mockFetch(anilistWith(28, 'FINISHED'));
    await publishedTitle(28);

    const res = await request(app)
      .post('/v1/requests')
      .send({ sourceUrl: 'https://anilist.co/anime/154587', note: 'More please' });
    expect(res.status).toBe(400);
    expect(await ContentRequest.count()).toBe(0);
  });

  it('still lets readers vote on an open update request without a note', async () => {
    mockFetch(anilistWith(null, 'RELEASING'));
    await publishedTitle(100);
    await request(app).post('/v1/requests').send({ sourceUrl: 'https://anilist.co/anime/154587', note: '101 onwards' });

    app.locals.testUser = await makeUser('backer');
    const res = await request(app).post('/v1/requests').send({ sourceUrl: 'https://anilist.co/anime/154587' });
    expect(res.status).toBe(200);
    expect(res.body.outcome).toBe('voted');
  });

  it('previews a link: new, partly on Nadeshiko, complete, or already requested', async () => {
    mockFetch(anilistWith(28, 'FINISHED'));
    const fresh = await request(app)
      .post('/v1/requests/preview')
      .send({ sourceUrl: 'https://anilist.co/anime/154587' });
    expect(fresh.status).toBe(200);
    expect(fresh.body).toMatchObject({ category: 'ANIME', title: 'Frieren', existing: null, activeRequestId: null });

    const published = await publishedTitle(12);
    const partial = await request(app)
      .post('/v1/requests/preview')
      .send({ sourceUrl: 'https://anilist.co/anime/154587' });
    expect(partial.body.existing).toEqual({
      media: { id: published.publicId, slug: published.slug, name: published.nameEn || published.nameRomaji },
      episodes: 12,
      totalEpisodes: 28,
      complete: false,
    });

    published.episodeCount = 28;
    await published.save();
    const complete = await request(app)
      .post('/v1/requests/preview')
      .send({ sourceUrl: 'https://anilist.co/anime/154587' });
    expect(complete.body.existing).toMatchObject({ episodes: 28, totalEpisodes: 28, complete: true });

    published.episodeCount = 12;
    await published.save();
    const filed = await request(app)
      .post('/v1/requests')
      .send({ sourceUrl: 'https://anilist.co/anime/154587', note: 'The rest' });
    const requested = await request(app)
      .post('/v1/requests/preview')
      .send({ sourceUrl: 'https://anilist.co/anime/154587' });
    expect(requested.body.activeRequestId).toBe(filed.body.request.id);
  });

  it('never calls an airing show complete', async () => {
    mockFetch(anilistWith(28, 'RELEASING'));
    await publishedTitle(28);
    const res = await request(app).post('/v1/requests/preview').send({ sourceUrl: 'https://anilist.co/anime/154587' });
    expect(res.body.existing).toMatchObject({ complete: false });
  });

  it('asks for a title when the link gives none', async () => {
    mockFetch({});
    const missing = await request(app).post('/v1/requests').send({ sourceUrl: 'https://www.themoviedb.org/tv/94796' });
    expect(missing.status).toBe(400);

    const typed = await request(app).post('/v1/requests').send({
      sourceUrl: 'https://www.themoviedb.org/tv/94796',
      title: 'Hanzawa Naoki',
    });
    expect(typed.status).toBe(201);
    expect(typed.body.request).toMatchObject({
      category: 'JDRAMA',
      title: 'Hanzawa Naoki',
      coverUrl: null,
    });
  });

  it('refuses links from sites requests do not accept', async () => {
    const res = await request(app).post('/v1/requests').send({ sourceUrl: 'https://kitsu.app/anime/21' });
    expect(res.status).toBe(400);
  });

  it('files a MyAnimeList link under its MAL id with metadata from AniList', async () => {
    mockFetch(ANILIST);
    const res = await request(app)
      .post('/v1/requests')
      .send({ sourceUrl: 'https://myanimelist.net/anime/52991/Frieren' });

    expect(res.status).toBe(201);
    expect(res.body.outcome).toBe('created');
    expect(res.body.request).toMatchObject({ category: 'ANIME', title: 'Frieren' });
    const stored = await ContentRequest.findOneByOrFail({ publicId: res.body.request.id });
    expect(stored).toMatchObject({ externalSource: 'MAL', externalId: '52991' });

    const again = await request(app).post('/v1/requests').send({ sourceUrl: 'https://myanimelist.net/anime/52991' });
    expect(again.body.outcome).toBe('already_voted');
  });

  it('flags a request whose title matches another open one', async () => {
    mockFetch({});
    const first = await request(app).post('/v1/requests').send({
      sourceUrl: 'https://mydramalist.com/1-first-love',
      title: 'First Love',
    });
    app.locals.testUser = await makeUser('lookalike');
    const second = await request(app).post('/v1/requests').send({
      sourceUrl: 'https://www.themoviedb.org/tv/1',
      title: 'first love',
    });
    expect(second.status).toBe(201);

    app.locals.testUser = core.users.kevin;
    const admin = await request(app).get('/v1/admin/requests?flagged=true');
    expect(admin.body.items).toHaveLength(1);
    expect(admin.body.items[0].possibleDuplicateOf).toMatchObject({
      id: first.body.request.id,
    });
  });

  it('caps open requests per account and filings per day', async () => {
    mockFetch({});
    const user = await makeUser('busy');
    app.locals.testUser = user;
    for (let i = 1; i <= 5; i++) {
      const res = await request(app)
        .post('/v1/requests')
        .send({
          sourceUrl: `https://www.themoviedb.org/tv/${i}`,
          title: `Drama ${i}`,
        });
      expect(res.status).toBe(201);
    }
    const sixth = await request(app)
      .post('/v1/requests')
      .send({ sourceUrl: 'https://www.themoviedb.org/tv/6', title: 'Drama 6' });
    expect(sixth.status).toBe(403);
    expect(sixth.body.detail).toMatch(/a day/);

    // Older filings no longer count against the day; the open limit (5) still applies.
    await ContentRequest.query(`UPDATE "ContentRequest" SET "created_at" = now() - interval '2 days'`);
    const overOpenLimit = await request(app).post('/v1/requests').send({
      sourceUrl: 'https://www.themoviedb.org/tv/6',
      title: 'Drama 6',
    });
    expect(overOpenLimit.status).toBe(403);
    expect(overOpenLimit.body.detail).toMatch(/5 open requests/);
  });
});

describe('voting and the public list', () => {
  it('votes, takes a vote back, and sorts the list by score', async () => {
    mockFetch({});
    const a = await request(app)
      .post('/v1/requests')
      .send({ sourceUrl: 'https://www.themoviedb.org/tv/1', title: 'A' });
    const b = await request(app)
      .post('/v1/requests')
      .send({ sourceUrl: 'https://www.themoviedb.org/tv/2', title: 'B' });

    app.locals.testUser = await makeUser('voter');
    const voted = await request(app).post(`/v1/requests/${b.body.request.id}/vote`);
    expect(voted.status).toBe(200);
    expect(voted.body.voteCount).toBe(2);

    app.locals.testUser = null;
    const list = await request(app).get('/v1/requests');
    expect(list.status).toBe(200);
    expect(list.body.total).toBe(2);
    expect(list.body.items.map((item: { title: string }) => item.title)).toEqual(['B', 'A']);

    const recent = await request(app).get('/v1/requests?sort=RECENT&category=JDRAMA&q=a');
    expect(recent.body.items.map((item: { title: string }) => item.title)).toEqual(['A']);

    // Moving a request to IN_PROGRESS separates it from Open (ACTIVE) into the IN_PROGRESS tab.
    app.locals.testUser = core.users.kevin;
    await request(app).patch(`/v1/admin/requests/${a.body.request.id}`).send({ status: 'IN_PROGRESS' });
    app.locals.testUser = null;
    const openOnly = await request(app).get('/v1/requests?status=ACTIVE');
    expect(openOnly.body.items.map((item: { title: string }) => item.title)).toEqual(['B']);
    const inProgressOnly = await request(app).get('/v1/requests?status=IN_PROGRESS');
    expect(inProgressOnly.body.items.map((item: { title: string }) => item.title)).toEqual(['A']);
    app.locals.testUser = core.users.kevin;
    await request(app).patch(`/v1/admin/requests/${a.body.request.id}`).send({ status: 'OPEN' });

    app.locals.testUser = await User.findOneByOrFail({ username: 'voter' });
    const unvoted = await request(app).delete(`/v1/requests/${b.body.request.id}/vote`);
    expect(unvoted.body.voteCount).toBe(1);
    expect(a.status).toBe(201);
  });

  it('reports what the signed-in reader voted for and their allowance', async () => {
    mockFetch({});
    const created = await request(app)
      .post('/v1/requests')
      .send({ sourceUrl: 'https://www.themoviedb.org/tv/1', title: 'A' });
    const me = await request(app).get('/v1/requests/me');
    expect(me.status).toBe(200);
    expect(me.body).toMatchObject({
      isPatron: false,
      openCount: 1,
      openLimit: 5,
      boosts: { perMonth: 0, used: 0, remaining: 0 },
      votedIds: [created.body.request.id],
      boostedIds: [],
      ownIds: [created.body.request.id],
    });
  });

  it('lets the requester withdraw an open request only while nobody else voted', async () => {
    mockFetch({});
    const created = await request(app)
      .post('/v1/requests')
      .send({ sourceUrl: 'https://www.themoviedb.org/tv/1', title: 'A' });
    const id = created.body.request.id;

    const other = await makeUser('other');
    app.locals.testUser = other;
    expect((await request(app).delete(`/v1/requests/${id}`)).status).toBe(404);
    await request(app).post(`/v1/requests/${id}/vote`);

    app.locals.testUser = core.users.regular;
    expect((await request(app).delete(`/v1/requests/${id}`)).status).toBe(400);

    app.locals.testUser = other;
    await request(app).delete(`/v1/requests/${id}/vote`);
    app.locals.testUser = core.users.regular;
    expect((await request(app).delete(`/v1/requests/${id}`)).status).toBe(204);
    expect(await ContentRequest.count()).toBe(0);
  });
});

describe('boosts', () => {
  beforeEach(async () => {
    await Tier.upsert(
      {
        id: 'pro',
        displayName: 'Flower',
        monthlyQuotaLimit: 30000,
        patreonTierId: '28118736',
        monthlyRequestBoosts: 2,
      },
      ['id'],
    );
  });

  it('refuses readers without an active membership', async () => {
    mockFetch({});
    const created = await request(app)
      .post('/v1/requests')
      .send({ sourceUrl: 'https://www.themoviedb.org/tv/1', title: 'A' });
    const res = await request(app).post(`/v1/requests/${created.body.request.id}/boost`);
    expect(res.status).toBe(403);
  });

  it('spends the monthly allowance of the patron tier, once per request each UTC month', async () => {
    mockFetch({});
    const patron = await makeUser('patron');
    await makePatron(patron, '28118736');
    app.locals.testUser = patron;

    const ids: string[] = [];
    for (let i = 1; i <= 3; i++) {
      const res = await request(app)
        .post('/v1/requests')
        .send({
          sourceUrl: `https://www.themoviedb.org/tv/${i}`,
          title: `D${i}`,
        });
      ids.push(res.body.request.id);
    }

    const first = await request(app).post(`/v1/requests/${ids[0]}/boost`);
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ voteCount: 1, boostCount: 1, score: 6 });

    expect((await request(app).post(`/v1/requests/${ids[0]}/boost`)).status).toBe(409);
    expect((await request(app).post(`/v1/requests/${ids[1]}/boost`)).status).toBe(200);
    const third = await request(app).post(`/v1/requests/${ids[2]}/boost`);
    expect(third.status).toBe(403);
    expect(third.body.detail).toMatch(/this month/);

    const me = await request(app).get('/v1/requests/me');
    expect(me.body).toMatchObject({
      isPatron: true,
      openLimit: 15,
      boosts: { perMonth: 2, used: 2, remaining: 0 },
    });

    // Last month's boosts do not count against this month.
    await ContentRequestBoost.query(`UPDATE "ContentRequestBoost" SET "created_at" = now() - interval '40 days'`);
    const renewed = await request(app).get('/v1/requests/me');
    expect(renewed.body.boostedIds.sort()).toEqual(ids.slice(0, 2).sort());
    expect(renewed.body.boostedThisMonthIds).toEqual([]);
    expect(renewed.body.boosts.remaining).toBe(2);

    const repeat = await request(app).post(`/v1/requests/${ids[0]}/boost`);
    expect(repeat.status).toBe(200);
    expect(repeat.body).toMatchObject({ voteCount: 1, boostCount: 2, score: 11 });
    expect((await request(app).post(`/v1/requests/${ids[0]}/boost`)).status).toBe(409);
    const after = await request(app).get('/v1/requests/me');
    expect(after.body.boostedIds.sort()).toEqual(ids.slice(0, 2).sort());
    expect(after.body.boostedThisMonthIds).toEqual([ids[0]]);
    expect(after.body.boosts.remaining).toBe(1);
    expect((await request(app).post(`/v1/requests/${ids[2]}/boost`)).status).toBe(200);

    // Requests already in progress cannot receive new boosts.
    const inProgressId = (
      await request(app)
        .post('/v1/requests')
        .send({ sourceUrl: 'https://www.themoviedb.org/tv/50', title: 'Already Started' })
    ).body.request.id;
    app.locals.testUser = core.users.kevin;
    await request(app).patch(`/v1/admin/requests/${inProgressId}`).send({ status: 'IN_PROGRESS' });
    app.locals.testUser = patron;
    expect((await request(app).post(`/v1/requests/${inProgressId}/boost`)).status).toBe(400);
  });
});

describe('the admin side', () => {
  async function fileRequest(title: string, sourceUrl: string): Promise<string> {
    const res = await request(app).post('/v1/requests').send({ sourceUrl, title });
    return res.body.request.id;
  }

  it('needs a reason to decline, and shows it publicly', async () => {
    mockFetch({});
    const id = await fileRequest('A', 'https://www.themoviedb.org/tv/1');
    app.locals.testUser = core.users.kevin;

    expect((await request(app).patch(`/v1/admin/requests/${id}`).send({ status: 'DECLINED' })).status).toBe(400);
    const declined = await request(app).patch(`/v1/admin/requests/${id}`).send({
      status: 'DECLINED',
      declineReason: 'No Japanese subtitles exist.',
    });
    expect(declined.status).toBe(200);
    expect(declined.body.requester).toMatchObject({
      id: core.users.regular.id,
    });

    const list = await request(app).get('/v1/requests?status=DECLINED');
    expect(list.body.items[0]).toMatchObject({
      status: 'DECLINED',
      declineReason: 'No Japanese subtitles exist.',
    });
    expect(emails).toHaveLength(0);
  });

  it('emails voters when work starts and when the title is released, once per status', async () => {
    mockFetch({});
    const id = await fileRequest('A', 'https://www.themoviedb.org/tv/1');
    const optedOut = await makeUser('quiet');
    await User.update(optedOut.id, {
      preferences: { productEmails: { enabled: true, requests: false } },
    });
    app.locals.testUser = optedOut;
    await request(app).post(`/v1/requests/${id}/vote`);

    app.locals.testUser = core.users.kevin;
    await request(app).patch(`/v1/admin/requests/${id}`).send({ status: 'IN_PROGRESS' });
    await vi.waitFor(() => expect(emails).toHaveLength(1));
    expect(emails[0]!.data).toMatchObject({
      to: core.users.regular.email,
      kind: 'request-update',
    });
    expect(emails[0]!.data.subject).toMatch(/started/);
    expect(emails[0]!.key).toMatch(/-IN_PROGRESS-/);

    await request(app).patch(`/v1/admin/requests/${id}`).send({ status: 'RELEASED' });
    await vi.waitFor(() => expect(emails).toHaveLength(2));
    expect(emails[1]!.data.subject).toMatch(/is on Nadeshiko/);

    const released = await ContentRequest.findOneByOrFail({ publicId: id });
    expect(released.releasedAt).not.toBeNull();
  });

  it('moves a request without telling its voters when the admin says so', async () => {
    mockFetch({});
    const id = await fileRequest('Quiet', 'https://www.themoviedb.org/tv/1');

    app.locals.testUser = core.users.kevin;
    const started = await request(app).patch(`/v1/admin/requests/${id}`).send({ status: 'IN_PROGRESS', notify: false });
    expect(started.status).toBe(200);
    const released = await request(app).patch(`/v1/admin/requests/${id}`).send({ status: 'RELEASED', notify: false });
    expect(released.body.status).toBe('RELEASED');

    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(emails).toHaveLength(0);
  });

  it('merges a duplicate, moving its votes without counting anyone twice', async () => {
    mockFetch({});
    const keep = await fileRequest('Keep', 'https://www.themoviedb.org/tv/1');
    const both = await makeUser('both');
    app.locals.testUser = both;
    await request(app).post(`/v1/requests/${keep}/vote`);
    const dup = await fileRequest('Dup', 'https://mydramalist.com/2-dup');
    app.locals.testUser = await makeUser('only-dup');
    await request(app).post(`/v1/requests/${dup}/vote`);

    app.locals.testUser = core.users.kevin;
    const merged = await request(app).post(`/v1/admin/requests/${dup}/merge`).send({ intoId: keep });
    expect(merged.status).toBe(200);
    // regular + both on keep; both + only-dup on dup → regular, both, only-dup.
    expect(merged.body.voteCount).toBe(3);
    expect(await ContentRequestVote.countBy({ request: { publicId: dup } })).toBe(0);
    const declined = await ContentRequest.findOneByOrFail({ publicId: dup });
    expect(declined.status).toBe(ContentRequestStatus.DECLINED);
    expect(declined.declineReason).toMatch(/Merged into/);
  });
});

describe('listing my own and voted requests', () => {
  it('lists own requests across all statuses and voted or boosted requests separately', async () => {
    mockFetch({});
    const other = await makeUser('other');

    // Regular files two requests: one stays open, one is declined later.
    app.locals.testUser = core.users.regular;
    const ownOpen = (
      await request(app).post('/v1/requests').send({
        sourceUrl: 'https://www.themoviedb.org/tv/101',
        title: 'Own Open',
      })
    ).body.request.id;
    const ownDeclined = (
      await request(app).post('/v1/requests').send({
        sourceUrl: 'https://www.themoviedb.org/tv/102',
        title: 'Own Declined',
      })
    ).body.request.id;

    // Another user files two requests: regular votes on the first and ignores the second.
    app.locals.testUser = other;
    const otherVoted = (
      await request(app).post('/v1/requests').send({
        sourceUrl: 'https://www.themoviedb.org/tv/103',
        title: 'Other Voted',
      })
    ).body.request.id;
    await request(app).post('/v1/requests').send({
      sourceUrl: 'https://www.themoviedb.org/tv/104',
      title: 'Other Untouched',
    });

    app.locals.testUser = core.users.regular;
    await request(app).post(`/v1/requests/${otherVoted}/vote`);

    // Admin declines ownDeclined; it should still appear in regular's own requests.
    app.locals.testUser = core.users.kevin;
    await request(app)
      .patch(`/v1/admin/requests/${ownDeclined}`)
      .send({ status: 'DECLINED', declineReason: 'No subs' });

    app.locals.testUser = core.users.regular;
    const ownRes = await request(app).get('/v1/requests/mine?scope=OWN');
    expect(ownRes.status).toBe(200);
    expect(ownRes.body.total).toBe(2);
    expect(ownRes.body.items.map((r: { id: string }) => r.id).sort()).toEqual([ownOpen, ownDeclined].sort());

    const votedRes = await request(app).get('/v1/requests/mine?scope=VOTED');
    expect(votedRes.status).toBe(200);
    expect(votedRes.body.total).toBe(3);
    expect(votedRes.body.items.map((r: { id: string }) => r.id).sort()).toEqual(
      [ownOpen, ownDeclined, otherVoted].sort(),
    );

    const meRes = await request(app).get('/v1/requests/me');
    expect(meRes.status).toBe(200);
    expect(meRes.body.ownCount).toBe(2);
    expect(meRes.body.votedCount).toBe(3);
  });
});
