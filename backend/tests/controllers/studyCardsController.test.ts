import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { User } from '@app/models';
import { seedCoreFixtures } from '../fixtures/core';
import { request } from '../helpers/http';
import { useRawQueriesAgainstTestDb } from '../helpers/rawQuery';
import { setupTestSuite, TestDataSource } from '../helpers/setup';
import { KAO, keyOf, knew, NOMU, seedWords, TABERU } from '../helpers/studyFixtures';

const pickScenes = vi.hoisted(() => vi.fn());
vi.mock('@app/services/study/scenes', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@app/services/study/scenes')>()),
  pickScenes,
  countScenes: async () => 7,
}));
vi.mock('@app/workers/studyVocabularyQueue', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@app/workers/studyVocabularyQueue')>()),
  requestStudyVocabulary: vi.fn(),
}));

import { AppDataSource } from '@config/database';
import { buildApplication } from '@config/application';
import { router } from '@config/routes';
import { AuthType } from '@app/models/ApiPermission';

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

const get = (query: Record<string, unknown> = {}, path = '') =>
  request(app).get(`/v1/user/study/cards${path}`).query(query);
const send = (method: 'post' | 'patch', path: string, body: object) =>
  request(app)[method](`/v1/user/study${path}`).send(body);

beforeEach(async () => {
  vi.spyOn(AppDataSource, 'transaction').mockImplementation(((run: Parameters<typeof TestDataSource.transaction>[0]) =>
    TestDataSource.transaction(run as never)) as never);
  pickScenes.mockReset().mockResolvedValue(new Map());
  signedIn = (await seedCoreFixtures()).users.regular;
  await seedWords([TABERU, NOMU, KAO]);
  await send('post', '/cards', { words: [{ wordId: TABERU.id }, { wordId: NOMU.id }], from: 'word' });
});

describe('the list of cards', () => {
  it('needs a session', async () => {
    signedIn = null;

    for (const path of ['', '/keys', '/detail']) expect((await get({}, path)).status).toBe(401);
  });

  it('searches, filters, orders and counts', async () => {
    const found = await get({ q: ' ＥＡＴ ', filter: 'new', sort: 'reading', from: 'word', page: 1, locale: 'en' });

    expect(found.status).toBe(200);
    expect(found.body).toMatchObject({
      total: 1,
      counts: { all: 1, new: 1, paused: 0 },
      cards: [{ key: keyOf(TABERU), headword: '食べる', meaning: 'to eat', standing: 'new' }],
    });
    expect((await get({ q: 'nomu', kana: 'のむ' }, '/keys')).body).toEqual({ keys: [keyOf(NOMU)] });
    const orderOf = async (query: object) => (await get({ sort: 'reading', ...query }, '/keys')).body.keys;
    expect(await orderOf({})).toEqual([keyOf(TABERU), keyOf(NOMU)]);
    expect(await orderOf({ back: 1 })).toEqual([keyOf(NOMU), keyOf(TABERU)]);
    expect(await orderOf({ mark: 'slipping' })).toEqual([]);
  });

  it.each([
    [{ filter: 'forgotten' }],
    [{ mark: 'new' }],
    [{ sort: 'constructor' }],
    [{ from: 'moon' }],
    [{ from: 'episode' }],
    [{ page: 'two' }],
    [{ filter: ['new', 'paused'] }],
  ])('refuses %o', async (query) => {
    expect((await get(query)).status).toBe(400);
  });

  it('looks for what is meant, whatever quotes and spaces came with it', async () => {
    for (const q of ['"eat"', '“to  eat”', "'eat", '\u3000to\teat ', '「食べる」']) {
      const { cards } = (await get({ q })).body;
      expect([q, cards.map((card: { headword: string }) => card.headword)]).toEqual([q, ['食べる']]);
    }
  });

  it('takes any text as a search', async () => {
    for (const q of ['\0', '(', '\\', '%', '***:x', '\ud800', 'あ'.repeat(500)]) {
      expect((await get({ q })).status).toBe(200);
    }
  });
});

describe('one card', () => {
  it('comes with where it stands and its history', async () => {
    const found = await get({ key: keyOf(TABERU), locale: 'es' }, '/detail');

    expect(found.body).toMatchObject({
      card: { key: keyOf(TABERU), word: { headword: '食べる' } },
      standing: 'new',
      addedFrom: 'word',
      memory: null,
      position: 1,
      scenes: 7,
      reviews: [],
    });
    expect((await get({ key: keyOf(KAO) }, '/detail')).status).toBe(404);
    expect((await get({}, '/detail')).status).toBe(404);
  });

  it('moves to another word and answers with its new key', async () => {
    const move = (word: unknown) => send('patch', '/cards', { key: keyOf(TABERU), word });

    const moved = await move({ wordId: KAO.id, reading: 'カオ' });

    expect(moved.body).toEqual({ key: keyOf(KAO) });
    const [{ word_ids: learnt }] = await TestDataSource.query(`SELECT word_ids FROM "UserVocabularySource"`);
    expect(learnt).toEqual([NOMU.id, KAO.id]);
    expect((await send('patch', '/cards', { key: keyOf(KAO), word: { wordId: NOMU.id } })).status).toBe(409);
    expect((await move({ wordId: 'x' })).status).toBe(400);
    expect((await move(null)).status).toBe(400);
  });
});

it('gives a word a card by ear only with a clear scene, and it stops and comes back with the word', async () => {
  const heard = (word: typeof TABERU) => keyOf(word).replace('reading', 'listening');
  const key = heard(TABERU);
  const hear = (of: string) => send('post', '/cards/by-ear', { key: of });
  const byEar = async () => (await get({ mark: 'byEar' })).body.total;

  expect((await hear(keyOf(TABERU))).body).toEqual({ key: null, added: false });
  expect(await byEar()).toBe(0);
  pickScenes.mockResolvedValue(new Map([TABERU, KAO].map((word) => [heard(word), [{ segment: {} }]])));
  expect((await hear(keyOf(TABERU))).body).toEqual({ key, added: true });
  expect((await hear(keyOf(TABERU))).body).toEqual({ key, added: false });
  expect([(await hear('x')).status, (await hear(keyOf(KAO))).status]).toEqual([400, 404]);

  await send('post', '/cards/actions', { action: 'remove', keys: [keyOf(TABERU)] });
  expect(await byEar()).toBe(0);
  await send('post', '/cards', { words: [{ wordId: TABERU.id }], from: 'word' });
  expect(await byEar()).toBe(1);
});

it('makes no card for a list that is behind, where a session gets one', async () => {
  const key = keyOf(KAO);
  const cards = async () => (await get({})).body.total;

  const paused = await send('post', '/cards/actions', {
    action: 'suspend',
    keys: [key, keyOf(TABERU)],
    existing: true,
  });
  expect(paused.body).toMatchObject({ cards: 1 });
  expect((await send('patch', '/cards', { key, note: 'mine', existing: true })).status).toBe(404);
  expect(await cards()).toBe(2);

  expect((await send('post', '/cards/actions', { action: 'suspend', keys: [key] })).body).toMatchObject({ cards: 1 });
  expect(await cards()).toBe(3);
});

it('changes nothing when someone else has signed in since the page was opened', async () => {
  const reader = (signedIn?.id ?? 0) + 1;

  expect((await send('post', '/cards/actions', { action: 'remove', keys: [keyOf(TABERU)], reader })).status).toBe(403);
  expect((await send('patch', '/cards', { key: keyOf(TABERU), note: 'mine', reader })).status).toBe(403);
  expect((await get({ key: keyOf(TABERU) }, '/detail')).body).toMatchObject({ standing: 'new', card: { note: null } });
});

it('starting many cards over is taken back in one go', async () => {
  await send('post', '/reviews', { reviews: [knew(TABERU, Date.now()), knew(NOMU, Date.now())] });
  const restarted = await send('post', '/cards/actions', { action: 'restart', keys: [keyOf(TABERU), keyOf(NOMU)] });

  const undone = await send('post', '/undo', { clientIds: restarted.body.undo });

  expect(undone.body.undone).toHaveLength(2);
  expect((await get({ key: keyOf(TABERU) }, '/detail')).body.reviews).toMatchObject([{ rating: 3 }]);
  expect((await send('post', '/undo', { clientIds: ['x'] })).status).toBe(400);
  expect((await send('post', '/undo', { clientIds: 'x' })).status).toBe(400);
});

describe('the deck of a card', () => {
  /** The deck where the words that the reader saved are. */
  const mine = async (): Promise<number> => (await get()).body.cards[0].deck;

  it('is one of the reader’s, and it says where they were', async () => {
    const keys = [keyOf(TABERU)];
    const from = await mine();
    const { id: to } = (await send('post', '/decks', { name: 'Kitchen' })).body;
    for (const [deck, expected] of [
      [undefined, 400],
      ['x', 400],
      [0, 400],
      [-1, 400],
      [99999999, 404],
    ] as const) {
      const { status } = await send('post', '/cards/deck', { keys, deck });
      expect(status, String(deck)).toBe(expected);
    }
    expect((await send('post', '/cards/deck', { keys, deck: from })).body).toEqual({ cards: 0, before: [] });
    expect((await send('post', '/cards/deck', { keys, deck: to })).body).toEqual({
      cards: 1,
      before: [{ deck: from, keys }],
    });
    expect((await send('post', '/cards/deck', { keys: 'all', deck: from })).status).toBe(400);
  });

  it('chooses what the list shows', async () => {
    const deck = await mine();
    const { body } = await get({ deck });
    expect(body).toMatchObject({ total: 2, cards: [{ deck }, { deck }] });
    expect((await get({ deck: deck + 999 })).body.total).toBe(0);
    for (const wrong of [{ deck: 'x' }, { source: 'x' }]) expect((await get(wrong)).status).toBe(400);
  });

  it('is not changed by the page of another account', async () => {
    const change = { keys: [keyOf(TABERU)], deck: await mine(), reader: 999999 };
    expect((await send('post', '/cards/deck', change)).status).toBe(403);
  });
});
