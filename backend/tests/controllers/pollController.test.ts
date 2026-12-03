import type { Application, NextFunction, Request, Response } from 'express';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PatreonConnection, Poll, PollVote, User, UserRoleType } from '@app/models';
import { ApiKeyKind, ApiPermission, AuthType } from '@app/models/ApiPermission';
import { buildApplication } from '@config/application';
import { AdminRoutes, PollsRoutes } from '@config/routes';
import { seedCoreFixtures } from '../fixtures/core';
import { request } from '../helpers/http';
import { setupTestSuite } from '../helpers/setup';

setupTestSuite();

let app: Application;
let admin: User;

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

async function makeUser(name: string, role: UserRoleType = UserRoleType.USER): Promise<User> {
  return User.create({
    username: name,
    email: `${name}-${Date.now()}-${Math.random().toString(36).slice(2)}@nadeshiko.test`,
    isVerified: true,
    isActive: true,
    role,
    preferences: {},
  }).save();
}

async function makePatron(user: User): Promise<void> {
  await PatreonConnection.create({
    userId: user.id,
    patreonUserId: `p-${user.id}`,
    accessTokenCiphertext: 'x',
    refreshTokenCiphertext: 'x',
    accessTokenExpiresAt: new Date(Date.now() + 3_600_000),
    patronStatus: 'active_patron',
    entitledAmountCents: 500,
    entitledTierIds: ['t'],
    membershipCheckedAt: new Date(),
  }).save();
}

async function createPoll(body: Record<string, unknown>) {
  app.locals.testUser = admin;
  const res = await request(app).post('/v1/admin/polls').send(body);
  expect(res.status).toBe(201);
  return res.body as { id: string; options: { id: string }[] };
}

beforeAll(async () => {
  await seedCoreFixtures();
  app = buildApplication({
    rateLimit: false,
    beforeRoutes: [testAuthMiddleware],
    mountRoutes: (instance) => {
      instance.use('/', PollsRoutes);
      instance.use('/', AdminRoutes);
    },
  });
});

beforeEach(async () => {
  await Poll.query('DELETE FROM "Poll"');
  admin = await makeUser('poll-admin', UserRoleType.ADMIN);
});

describe('creating polls', () => {
  it('creates a poll with its options in order', async () => {
    const poll = await createPoll({ question: '  What next?  ', options: ['Vocabulary', 'Names', 'Anki'] });
    expect(poll).toMatchObject({
      question: 'What next?',
      multiple: false,
      audience: 'ALL',
      closesAt: null,
      isOpen: true,
      voterCount: 0,
      options: [
        { label: 'Vocabulary', voteCount: 0 },
        { label: 'Names', voteCount: 0 },
        { label: 'Anki', voteCount: 0 },
      ],
    });
  });

  it('refuses duplicate or blank options and a close date in the past', async () => {
    app.locals.testUser = admin;
    const same = await request(app)
      .post('/v1/admin/polls')
      .send({ question: 'Q', options: ['A', 'a'] });
    expect(same.status).toBe(400);
    const blank = await request(app)
      .post('/v1/admin/polls')
      .send({ question: 'Q', options: ['A', '   '] });
    expect(blank.status).toBe(400);
    const past = await request(app)
      .post('/v1/admin/polls')
      .send({ question: 'Q', options: ['A', 'B'], closesAt: new Date(Date.now() - 60_000).toISOString() });
    expect(past.status).toBe(400);
  });
});

describe('voting', () => {
  it('hides the counts until the reader votes, then counts the vote once', async () => {
    const poll = await createPoll({ question: 'What next?', options: ['A', 'B'] });
    const reader = await makeUser('reader');
    app.locals.testUser = reader;

    const before = await request(app).get('/v1/polls');
    expect(before.status).toBe(200);
    expect(before.body.total).toBe(1);
    expect(before.body.items[0]).toMatchObject({ canVote: true, myVote: null, restricted: false });
    expect(before.body.items[0].options.map((o: { voteCount: number | null }) => o.voteCount)).toEqual([null, null]);

    const voted = await request(app)
      .post(`/v1/polls/${poll.id}/vote`)
      .send({ optionIds: [poll.options[1]!.id] });
    expect(voted.status).toBe(200);
    expect(voted.body).toMatchObject({ canVote: false, voterCount: 1, myVote: [poll.options[1]!.id] });
    expect(voted.body.options.map((o: { voteCount: number }) => o.voteCount)).toEqual([0, 1]);

    const again = await request(app)
      .post(`/v1/polls/${poll.id}/vote`)
      .send({ optionIds: [poll.options[0]!.id] });
    expect(again.status).toBe(409);
    expect(await PollVote.countBy({ userId: reader.id })).toBe(1);
  });

  it('takes one option on a single-answer poll and several on a multiple-answer one', async () => {
    const single = await createPoll({ question: 'One', options: ['A', 'B', 'C'] });
    const multi = await createPoll({ question: 'Many', options: ['A', 'B', 'C'], multiple: true });
    app.locals.testUser = await makeUser('picker');

    const two = await request(app)
      .post(`/v1/polls/${single.id}/vote`)
      .send({ optionIds: [single.options[0]!.id, single.options[1]!.id] });
    expect(two.status).toBe(400);

    const many = await request(app)
      .post(`/v1/polls/${multi.id}/vote`)
      .send({ optionIds: [multi.options[0]!.id, multi.options[2]!.id] });
    expect(many.status).toBe(200);
    expect(many.body.voterCount).toBe(1);
    expect(many.body.options.map((o: { voteCount: number }) => o.voteCount)).toEqual([1, 0, 1]);
  });

  it('refuses an option from another poll', async () => {
    const first = await createPoll({ question: 'First', options: ['A', 'B'] });
    const second = await createPoll({ question: 'Second', options: ['C', 'D'] });
    app.locals.testUser = await makeUser('mixer');
    const res = await request(app)
      .post(`/v1/polls/${first.id}/vote`)
      .send({ optionIds: [second.options[0]!.id] });
    expect(res.status).toBe(400);
  });

  it('keeps patron polls to patrons', async () => {
    const poll = await createPoll({ question: 'Patrons only', options: ['A', 'B'], audience: 'PATRONS' });

    const reader = await makeUser('not-patron');
    app.locals.testUser = reader;
    const list = await request(app).get('/v1/polls');
    expect(list.body.items[0]).toMatchObject({ restricted: true, canVote: false });
    const refused = await request(app)
      .post(`/v1/polls/${poll.id}/vote`)
      .send({ optionIds: [poll.options[0]!.id] });
    expect(refused.status).toBe(403);

    const patron = await makeUser('patron');
    await makePatron(patron);
    app.locals.testUser = patron;
    const ok = await request(app)
      .post(`/v1/polls/${poll.id}/vote`)
      .send({ optionIds: [poll.options[0]!.id] });
    expect(ok.status).toBe(200);
  });

  it('shows a signed-out reader the question but no counts, and no vote', async () => {
    await createPoll({ question: 'Public', options: ['A', 'B'] });
    app.locals.testUser = undefined;
    const res = await request(app).get('/v1/polls');
    expect(res.status).toBe(200);
    expect(res.body.items[0]).toMatchObject({ canVote: false, myVote: null, restricted: false });
    expect(res.body.items[0].options[0].voteCount).toBeNull();
  });
});

describe('closing', () => {
  it('moves a closed poll to the closed list with public counts and refuses new votes', async () => {
    const poll = await createPoll({ question: 'Closing', options: ['A', 'B'] });
    app.locals.testUser = await makeUser('early');
    await request(app)
      .post(`/v1/polls/${poll.id}/vote`)
      .send({ optionIds: [poll.options[0]!.id] });

    app.locals.testUser = admin;
    const closed = await request(app).patch(`/v1/admin/polls/${poll.id}`).send({ closeNow: true });
    expect(closed.status).toBe(200);
    expect(closed.body.isOpen).toBe(false);

    app.locals.testUser = await makeUser('late');
    expect((await request(app).get('/v1/polls')).body.total).toBe(0);
    const closedList = await request(app).get('/v1/polls').query({ status: 'CLOSED' });
    expect(closedList.body.items[0].options.map((o: { voteCount: number }) => o.voteCount)).toEqual([1, 0]);
    const late = await request(app)
      .post(`/v1/polls/${poll.id}/vote`)
      .send({ optionIds: [poll.options[1]!.id] });
    expect(late.status).toBe(400);
  });
});

describe('editing and deleting', () => {
  it('lets options change only while nobody has voted', async () => {
    const poll = await createPoll({ question: 'Edit me', options: ['A', 'B'] });
    app.locals.testUser = admin;
    const edited = await request(app)
      .patch(`/v1/admin/polls/${poll.id}`)
      .send({ options: ['X', 'Y', 'Z'], question: 'Edited' });
    expect(edited.status).toBe(200);
    expect(edited.body.question).toBe('Edited');
    expect(edited.body.options.map((o: { label: string }) => o.label)).toEqual(['X', 'Y', 'Z']);

    app.locals.testUser = await makeUser('voter');
    await request(app)
      .post(`/v1/polls/${poll.id}/vote`)
      .send({ optionIds: [edited.body.options[0].id] });

    app.locals.testUser = admin;
    const locked = await request(app)
      .patch(`/v1/admin/polls/${poll.id}`)
      .send({ options: ['P', 'Q'] });
    expect(locked.status).toBe(409);
    const renamed = await request(app).patch(`/v1/admin/polls/${poll.id}`).send({ question: 'Still fine' });
    expect(renamed.status).toBe(200);
  });

  it('deletes a poll with its votes, and shows admins the counts of every poll', async () => {
    const poll = await createPoll({ question: 'Delete me', options: ['A', 'B'] });
    app.locals.testUser = admin;
    const list = await request(app).get('/v1/admin/polls');
    expect(list.body.items[0].options[0].voteCount).toBe(0);

    const res = await request(app).delete(`/v1/admin/polls/${poll.id}`);
    expect(res.status).toBe(204);
    expect(await Poll.countBy({ publicId: poll.id })).toBe(0);
    expect((await request(app).delete(`/v1/admin/polls/${poll.id}`)).status).toBe(404);
  });
});
