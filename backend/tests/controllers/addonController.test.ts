import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AddonState, AnkiCard, AnkiLinks } from '@brigadasos/nadeshiko-shared/ankiAddon';
import { usualWeights } from '@brigadasos/nadeshiko-shared/fsrs';
import type { ImportedCard, ImportedReview } from '@brigadasos/nadeshiko-shared/studyImport';
import type { User } from '@app/models';
import { seedCoreFixtures } from '../fixtures/core';
import { request } from '../helpers/http';
import { useRawQueriesAgainstTestDb } from '../helpers/rawQuery';
import { setupTestSuite, TestDataSource } from '../helpers/setup';
import { bringIn, lookupOf, manyWords, sendFile, storeWords } from '../services/study/import/files';

const { send, requestStudyVocabulary, loadWordAttributionLookup } = vi.hoisted(() => ({
  send: vi.fn(),
  requestStudyVocabulary: vi.fn(),
  loadWordAttributionLookup: vi.fn(),
}));
vi.mock('@app/workers/pgBossClient', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@app/workers/pgBossClient')>()),
  getPgBoss: () => ({ send }),
}));
vi.mock('@app/workers/studyVocabularyQueue', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@app/workers/studyVocabularyQueue')>()),
  requestStudyVocabulary,
}));
vi.mock('@app/services/search/segmentDocument/wordAttributionLookup', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@app/services/search/segmentDocument/wordAttributionLookup')>()),
  loadWordAttributionLookup,
}));

import { auth } from '@config/auth';
import { buildApplication } from '@config/application';
import { config } from '@config/config';
import { AppDataSource } from '@config/database';
import { router } from '@config/routes';
import { ApiPermission, AuthType } from '@app/models/ApiPermission';
import { clearOldLinks } from '@app/services/anki/links';
import { actOnCards } from '@app/services/study/actions';
import { checkImport } from '@app/services/study/import/bring';

setupTestSuite();
useRawQueriesAgainstTestDb();

const DAY = 86_400_000;
const WORDS = manyWords(6);
const LOOKUP = lookupOf(WORDS);

let reader: User;
let other: User;
let signedIn: User;
let impersonatedBy: string | undefined;

const app = buildApplication({
  rateLimit: false,
  beforeRoutes: [
    (req, _res, next) => {
      // A browser has a session, and the add-on its key.
      if (!req.headers.authorization) {
        req.user = signedIn;
        req.auth = { type: AuthType.SESSION, impersonatedBy } as never;
      }
      next();
    },
  ],
  mountRoutes: (instance) => {
    instance.use('/', router);
  },
});

/** Better Auth keeps the keys on a connection of its own, which does not see what a test writes. */
const createKey = vi.fn();
const newKey = async ({ body }: { body: { userId: string; permissions: unknown; rateLimitMax: number } }) => {
  const key = `nade_${randomUUID()}`;
  const [{ id }] = await TestDataSource.query(
    `INSERT INTO "apikey" (key, "referenceId", permissions, "rateLimitMax") VALUES ($1, $2, $3, $4) RETURNING id`,
    [key, body.userId, JSON.stringify(body.permissions), body.rateLimitMax],
  );
  return { id: String(id), key };
};
const checkKey = async ({ body }: { body: { key: string } }) => {
  const [row] = await TestDataSource.query('SELECT * FROM "apikey" WHERE key = $1', [body.key]);
  return row
    ? { valid: true, key: { ...row, permissions: JSON.parse(row.permissions) } }
    : { valid: false, error: { code: 'KEY_NOT_FOUND' } };
};

const site = {
  get: (path: string) => request(app).get(`/v1/user/anki${path}`),
  post: (path: string, body: object = {}) => request(app).post(`/v1/user/anki${path}`).send(body),
  put: (path: string, body: object = {}) => request(app).put(`/v1/user/anki${path}`).send(body),
  delete: (path: string) => request(app).delete(`/v1/user/anki${path}`),
};
const links = async (): Promise<AnkiLinks> => (await site.get('')).body;

/** An Anki that is linked, with what it can ask for. */
interface Anki {
  key: string;
  id: string;
  get: (path: string) => ReturnType<typeof site.get>;
  post: (path: string, body?: object) => ReturnType<typeof site.get>;
  put: (path: string, body?: object) => ReturnType<typeof site.get>;
  delete: (path: string) => ReturnType<typeof site.get>;
  state: () => Promise<AddonState>;
}
const ankiWith = (key: string, id = ''): Anki => {
  const ask = (method: 'get' | 'post' | 'put' | 'delete') => (path: string, body?: object) =>
    request(app)[method](`/v1/addon${path}`).set('Authorization', `Bearer ${key}`).send(body);
  const get = ask('get');
  return {
    key,
    id,
    get,
    post: ask('post'),
    put: ask('put'),
    delete: ask('delete'),
    state: async () => (await get('/state')).body,
  };
};

const ABOUT = { anki: '26.11', addon: '1.0.0', system: 'Windows' };
let addresses = 0;
const askCode = (about: object, address: string) =>
  request(app).post('/v1/addon/link').set('CF-Connecting-IP', address).send({ about });
/** Each from an address of its own: one gets only so many. */
const newCode = async (about: object = ABOUT): Promise<{ device: string; code: string }> => {
  addresses += 1;
  return (await askCode(about, `198.51.100.${addresses}`)).body;
};
const claim = (device: unknown) => request(app).post('/v1/addon/link/claim').send({ device });
async function linkAnki(about: object = ABOUT): Promise<Anki> {
  const { device, code } = await newCode(about);
  await site.post('/code', { code, approve: true });
  const { key } = (await claim(device)).body;
  const [{ id }] = await TestDataSource.query(
    'SELECT l.id FROM "AnkiLink" l JOIN "apikey" k ON k.id = l.key_id WHERE k.key = $1',
    [key],
  );
  return ankiWith(key, id);
}

beforeEach(async () => {
  vi.spyOn(AppDataSource, 'transaction').mockImplementation(((run: Parameters<typeof TestDataSource.transaction>[0]) =>
    TestDataSource.transaction(run as never)) as never);
  const api = auth.api as unknown as Record<'createApiKey' | 'verifyApiKey', (args: never) => Promise<unknown>>;
  createKey.mockReset().mockImplementation(newKey);
  vi.spyOn(api, 'createApiKey').mockImplementation(createKey);
  vi.spyOn(api, 'verifyApiKey').mockImplementation(checkKey);
  send.mockReset().mockResolvedValue('job');
  requestStudyVocabulary.mockReset().mockResolvedValue(undefined);
  loadWordAttributionLookup.mockReset().mockResolvedValue(LOOKUP);
  ({ regular: reader, david: other } = (await seedCoreFixtures()).users);
  signedIn = reader;
  impersonatedBy = undefined;
});

describe('linking an Anki', () => {
  it('takes a yes to its code, and gives its key only once', async () => {
    const started = await askCode(ABOUT, '203.0.113.1');
    expect(started.status).toBe(201);
    const { device, code, url, expiresIn, every } = started.body;
    expect(code).toMatch(/^[2-9B-DF-HJ-NP-TV-XZ]{4}-[2-9B-DF-HJ-NP-TV-XZ]{4}$/);
    expect({ url, expiresIn, every }).toEqual({
      url: `${config.BASE_URL}/link/anki?code=${code}`,
      expiresIn: 600,
      every: 2,
    });
    expect((await claim(device)).status).toBe(202);

    // As the reader may write it.
    const written = code.toLowerCase().replace('-', ' ');
    const found = await site.get(`/code?code=${encodeURIComponent(written)}`);
    expect(found.body).toEqual({ about: ABOUT, createdAt: expect.any(Number) });
    expect((await site.post('/code', { code: written, approve: true })).status).toBe(204);

    const collected = await claim(device);
    expect([collected.status, collected.body]).toEqual([
      200,
      { key: expect.stringMatching(/^nade_/), account: { name: reader.username } },
    ]);
    expect(createKey).toHaveBeenCalledOnce();
    expect(createKey.mock.lastCall?.[0].body).toMatchObject({
      userId: String(reader.id),
      permissions: { api: [ApiPermission.USE_ANKI_ADDON] },
    });

    const again = await claim(device);
    expect([again.status, again.body]).toEqual([410, { status: 'expired' }]);
    expect((await site.get(`/code?code=${code}`)).status).toBe(404);
    expect((await links()).links).toEqual([expect.objectContaining({ about: ABOUT, history: null, wordsAt: null })]);
    expect((await ankiWith(collected.body.key).state()).account).toEqual({ name: reader.username });
  });

  it('gives nothing to one the reader does not know', async () => {
    const { device, code } = await newCode();
    await site.post('/code', { code, approve: false });
    for (let i = 0; i < 2; i += 1) {
      const answer = await claim(device);
      expect([answer.status, answer.body]).toEqual([410, { status: 'refused' }]);
    }
    expect((await site.post('/code', { code, approve: true })).status).toBe(404);
    expect((await links()).links).toEqual([]);
  });

  it('forgets a code after ten minutes, but keeps a yes of the last second', async () => {
    const age = (code: string, seconds: number) =>
      TestDataSource.query(`UPDATE "AnkiLinkCode" SET expires_at = now() + $2 * interval '1 second' WHERE code = $1`, [
        code.replace('-', ''),
        seconds,
      ]);
    const [late, just] = [await newCode(), await newCode()];
    await age(late.code, -1);
    await age(just.code, 1);
    expect((await site.get(`/code?code=${late.code}`)).status).toBe(404);
    expect((await site.post('/code', { code: late.code, approve: true })).status).toBe(404);
    expect((await claim(late.device)).body).toEqual({ status: 'expired' });

    await site.post('/code', { code: just.code, approve: true });
    const [{ left }] = await TestDataSource.query(
      `SELECT EXTRACT(epoch FROM expires_at - now())::int AS left FROM "AnkiLinkCode" WHERE code = $1`,
      [just.code.replace('-', '')],
    );
    expect(left).toBe(60);
    expect((await claim(just.device)).status).toBe(200);
  });

  it('is of the account that answers first, and of nobody for an administrator who is only looking', async () => {
    const { device, code } = await newCode();
    impersonatedBy = '1';
    expect((await site.post('/code', { code, approve: true })).status).toBe(403);
    impersonatedBy = undefined;
    signedIn = other;
    // Pressed on a page that still showed the name of the reader before.
    expect((await site.post('/code', { code, approve: true, reader: reader.id })).status).toBe(403);
    expect((await site.post('/code', { code, approve: true, reader: other.id })).status).toBe(204);
    signedIn = reader;
    expect((await site.post('/code', { code, approve: true })).status).toBe(404);
    expect((await claim(device)).body.account).toEqual({ name: other.username });
  });

  it('gives one address only so many codes', async () => {
    for (let i = 0; i < 20; i += 1) expect((await askCode(ABOUT, '203.0.113.2')).status).toBe(201);
    expect((await askCode(ABOUT, '203.0.113.2')).status).toBe(429);
    expect((await askCode(ABOUT, '203.0.113.3')).status).toBe(201);
  });

  it('does not let one account try codes for ever', async () => {
    const { code } = await newCode();
    // Right ones do not count.
    for (let i = 0; i < 12; i += 1) expect((await site.get(`/code?code=${code}`)).status).toBe(200);
    for (let i = 0; i < 10; i += 1)
      expect((await site.get(`/code?code=2222-222${i % 8 ? 'B' : 'C'}`)).status).toBe(404);
    expect((await site.get(`/code?code=${code}`)).status).toBe(429);
    expect((await site.post('/code', { code, approve: true })).status).toBe(429);
    signedIn = other;
    expect((await site.get(`/code?code=${code}`)).status).toBe(200);
  });

  it.each([
    [{}, 400],
    [{ device: 7 }, 400],
    [{ device: 'made-up' }, 410],
  ])('has no key for %j', async (body, status) => {
    expect((await request(app).post('/v1/addon/link/claim').send(body)).status).toBe(status);
  });

  it('shows the reader versions and a system, not what somebody else wrote', async () => {
    const { code } = await newCode({ anki: '26.11', addon: '<b>Click here</b>', system: 'Your account is blocked' });
    expect((await site.get(`/code?code=${code}`)).body.about).toEqual({ anki: '26.11', addon: '', system: '' });
  });

  it('keeps the yes when the key could not be made', async () => {
    const { device, code } = await newCode();
    await site.post('/code', { code, approve: true });
    createKey.mockRejectedValueOnce(new Error('the database is busy'));
    // The test runs in a transaction of its own, where a failure inside would undo nothing.
    await TestDataSource.query('SAVEPOINT before');
    expect((await claim(device)).status).toBe(500);
    await TestDataSource.query('ROLLBACK TO SAVEPOINT before');
    expect((await claim(device)).status).toBe(200);
  });

  it('keeps five: the one that has not been here for longest goes, with its key', async () => {
    const ankis: Anki[] = [];
    for (let i = 0; i < 5; i += 1) {
      const anki = await linkAnki();
      await TestDataSource.query(`UPDATE "AnkiLink" SET seen_at = now() - $2 * interval '1 day' WHERE id = $1`, [
        anki.id,
        i === 2 ? 40 : i,
      ]);
      ankis.push(anki);
    }
    await linkAnki();
    const left = (await links()).links.map(({ id }) => id);
    expect(left).toHaveLength(5);
    expect(left).not.toContain(ankis[2].id);
    expect((await ankis[2].get('/state')).status).toBe(401);
    expect((await ankis[1].get('/state')).status).toBe(200);
  });

  it('ends from Anki, from the site or with its key, and never by another reader', async () => {
    const [first, second, third] = [await linkAnki(), await linkAnki(), await linkAnki()];
    signedIn = other;
    expect((await site.delete(`/links/${first.id}`)).status).toBe(404);
    signedIn = reader;
    expect((await site.delete('/links/1')).status).toBe(404);

    expect((await first.delete('/link')).status).toBe(204);
    expect((await site.delete(`/links/${second.id}`)).status).toBe(204);
    await TestDataSource.query('DELETE FROM "apikey" WHERE key = $1', [third.key]);
    for (const anki of [first, second, third]) expect((await anki.get('/state')).status).toBe(401);
    expect((await links()).links).toEqual([]);
    expect(await TestDataSource.query('SELECT 1 FROM "apikey" WHERE "referenceId" = $1', [String(reader.id)])).toEqual(
      [],
    );
  });
});

describe('the key of an Anki', () => {
  interface Route {
    path: string;
    method: 'get' | 'post' | 'put' | 'patch' | 'delete';
  }
  const routes = (router.stack as Array<{ route?: { path: string; methods: Record<string, boolean> } }>).flatMap(
    ({ route }): Route[] =>
      route
        ? Object.keys(route.methods).map((method) => ({ path: route.path, method: method as Route['method'] }))
        : [],
  );
  const routesOf = (isAddon: boolean) =>
    routes
      .filter(({ path }) => typeof path === 'string' && path.startsWith('/v1/addon/') === isAddon)
      .map(({ path, method }) => ({ method, path: path.replace(/:\w+/g, '1') }));

  it('opens nothing but the routes of the add-on', async () => {
    const { key } = await linkAnki();
    const others = routesOf(false).filter(({ path }) => path.startsWith('/v1/'));
    expect(others.length).toBeGreaterThan(150);
    const opened: string[] = [];
    for (const { method, path } of others) {
      const bare = await request(app)[method](path).set('Authorization', 'none');
      if (bare.status !== 401) continue;
      const { status } = await request(app)[method](path).set('Authorization', `Bearer ${key}`);
      if (status !== 401 && status !== 403) opened.push(`${method} ${path} ${status}`);
    }
    expect(opened).toEqual([]);
  });

  it('is the only one that opens them', async () => {
    const all = Object.values(ApiPermission).filter((name) => name !== ApiPermission.USE_ANKI_ADDON);
    const { key: wide } = await newKey({
      body: { userId: String(reader.id), permissions: { api: all }, rateLimitMax: 10 },
    });
    // The right permission, on a key that no Anki was linked with.
    const { key: loose } = await newKey({
      body: { userId: String(reader.id), permissions: { api: [ApiPermission.USE_ANKI_ADDON] }, rateLimitMax: 10 },
    });
    const own = routesOf(true).filter(({ path, method }) => method !== 'post' || !path.startsWith('/v1/addon/link'));
    expect(own.length).toBeGreaterThan(10);
    for (const { method, path } of own) {
      const statuses = [];
      for (const credentials of ['none', `Bearer ${wide}`, `Bearer ${loose}`, 'Bearer nade_made_up']) {
        statuses.push((await request(app)[method](path).set('Authorization', credentials)).status);
      }
      expect([path, statuses]).toEqual([path, [401, 403, 401, 401]]);
    }
  });
});

describe('what the add-on asks first', () => {
  it('has everything the reader set up on the site', async () => {
    const anki = await linkAnki();
    expect(await anki.state()).toEqual({
      account: { name: reader.username },
      options: { words: true, reviews: true },
      words: null,
      reviews: [],
      imported: null,
      profiles: [],
      waiting: 0,
      onHold: false,
      minVersion: '1.4.0',
      history: null,
      decks: [],
      own: 0,
      kept: 0,
    });

    const words = { decksQuery: 'deck:"日本語"', wordField: 'Word', readingField: 'Reading', matureIntervalDays: 30 };
    expect((await site.put('/words', words)).status).toBe(204);
    const profile = { id: 'p', deck: 'Mining', model: 'Lapis', key: 'Expression', tags: ['nadeshiko'] };
    reader.preferences = {
      ...reader.preferences,
      ankiAddon: { reviews: false },
      ankiProfiles: [
        { ...profile, fields: [{ key: 'Sentence', value: '{sentence}' }] },
        { id: 'half', deck: 'Mining', model: null },
      ],
    } as User['preferences'];
    await reader.save();
    expect(await anki.state()).toMatchObject({
      options: { words: true, reviews: false },
      words,
      // Nothing is studied here yet.
      reviews: [],
      profiles: [
        {
          deck: 'Mining',
          model: 'Lapis',
          key: 'Expression',
          fields: [{ key: 'Sentence', value: '{sentence}' }],
          tags: ['nadeshiko'],
        },
      ],
    });
  });

  it.each([
    { decksQuery: '', wordField: 'Word', matureIntervalDays: 21 },
    { decksQuery: 'deck:*', wordField: 'Word\u0000', matureIntervalDays: 21 },
    { decksQuery: 'deck:*', wordField: 'Word', matureIntervalDays: 0 },
  ])('does not keep decks that make no sense: %j', async (words) => {
    expect((await site.put('/words', words)).status).toBe(400);
  });

  it('lets the reader choose among the names of what each Anki has', async () => {
    const anki = await linkAnki();
    const names = {
      decks: ['日本語', 7, '', 'a\u0007'],
      noteTypes: [{ name: 'Lapis', fields: ['Expression', null] }, {}],
      main: '日本語',
      fsrs: false,
    };
    expect((await anki.put('/collection', { ...names, about: { ...ABOUT, anki: '26.12' } })).status).toBe(204);
    expect((await links()).links).toEqual([
      expect.objectContaining({
        about: { ...ABOUT, anki: '26.12' },
        collection: {
          decks: ['日本語'],
          noteTypes: [{ name: 'Lapis', fields: ['Expression'] }],
          main: '日本語',
          fsrs: false,
        },
      }),
    ]);
    // One that is not among its decks is not the main one.
    await anki.put('/collection', { ...names, main: 'Gone', fsrs: 'yes' });
    expect(Object.keys((await links()).links[0]?.collection ?? {}).sort()).toEqual(['decks', 'noteTypes']);
    const tooMany = { decks: Array.from({ length: 2_000 }, () => 'd'.repeat(500)), noteTypes: [] };
    expect((await anki.put('/collection', tooMany)).status).toBe(400);
  });
});

describe('a note that waits for Anki', () => {
  const url = (file: string) => `${config.R2_BASE_URL}/media/${file}`;
  const note = (more: object = {}) => ({
    deck: 'Mining',
    model: 'Lapis',
    fields: { Expression: '猫', Sentence: '<b>猫</b>がいる。' },
    tags: ['nadeshiko', 'two words'],
    media: [
      { name: 'abc.webp', url: url('abc.webp') },
      { name: 'abc.wav', data: 'UklGRg==' },
    ],
    word: '猫',
    ...more,
  });
  const sendNote = async (id = randomUUID(), more: object = {}): Promise<string> => {
    expect((await site.post('/notes', { reader: reader.id, id, note: note(more) })).status).toBe(204);
    return id;
  };
  const taken = async (anki: Anki): Promise<string[]> =>
    (await anki.post('/notes/claim')).body.notes.map(({ id }: { id: string }) => id);
  const age = (id: string, column: 'created_at' | 'claimed_at', time: string) =>
    TestDataSource.query(`UPDATE "AnkiOutbox" SET ${column} = now() - $2::interval WHERE id = $1`, [id, time]);

  it('arrives as it was made, once', async () => {
    const anki = await linkAnki();
    const id = await sendNote();
    expect((await site.post('/notes', { id, note: note() })).status).toBe(204);
    expect((await anki.state()).waiting).toBe(1);
    expect((await links()).notes).toEqual([{ id, word: '猫', error: null, at: expect.any(Number) }]);

    const claimed = await anki.post('/notes/claim');
    expect(claimed.body.notes).toEqual([{ id, note: { ...note(), tags: ['nadeshiko'] } }]);
    expect(await taken(anki)).toEqual([]);

    const results = [{ id, noteId: 1_797_897_600_123 }, { id: randomUUID(), noteId: 5 }, { id: 'x' }, null];
    expect((await anki.post('/notes/done', { results })).status).toBe(204);
    expect(await links()).toMatchObject({ notes: [], links: [{ notesAt: expect.any(Number) }] });
    const [kept] = await TestDataSource.query('SELECT note, note_id, error FROM "AnkiOutbox" WHERE id = $1', [id]);
    expect(kept).toEqual({ note: null, note_id: '1797897600123', error: null });
    await age(id, 'claimed_at', '2 days');
    expect(await taken(anki)).toEqual([]);
  });

  it('comes back to the same Anki when it did not confirm it, and to another only a day later', async () => {
    const [desk, laptop] = [await linkAnki(), await linkAnki()];
    const id = await sendNote();
    expect(await taken(desk)).toEqual([id]);
    await age(id, 'claimed_at', '11 minutes');
    expect(await taken(laptop)).toEqual([]);
    expect(await taken(desk)).toEqual([id]);
    await age(id, 'claimed_at', '25 hours');
    expect(await taken(laptop)).toEqual([id]);
    // The first one had it after all, and says so late.
    await desk.post('/notes/done', { results: [{ id, noteId: 9 }] });
    expect((await links()).notes).toEqual([]);
  });

  it('comes in order, some at a time', async () => {
    const anki = await linkAnki();
    const ids: string[] = [];
    for (let i = 0; i < 22; i += 1) {
      const id = await sendNote();
      await age(id, 'created_at', `${30 - i} minutes`);
      ids.push(id);
    }
    expect(await taken(anki)).toEqual(ids.slice(0, 20));
    expect(await taken(anki)).toEqual(ids.slice(20));
    expect(await taken(anki)).toEqual([]);
  });

  it('with large files comes in fewer, but never in none', async () => {
    const anki = await linkAnki();
    const data = 'A'.repeat(2_900_000);
    for (let i = 0; i < 4; i += 1) {
      const id = await sendNote(randomUUID(), { media: [{ name: 'a.wav', data }] });
      await age(id, 'created_at', `${9 - i} minutes`);
    }
    expect(await taken(anki)).toHaveLength(2);
    expect(await taken(anki)).toHaveLength(2);
  });

  it('that Anki does not take is told to the reader, with the reason', async () => {
    const anki = await linkAnki();
    const [first, second, third] = [await sendNote(), await sendNote(), await sendNote(randomUUID(), { word: ' ' })];
    await taken(anki);
    const results = [{ id: first, error: 'deck' }, { id: second, error: '<script>' }, { id: third }];
    await anki.post('/notes/done', { results });
    const next = await sendNote();
    const { notes, links: linked } = await links();
    expect(linked[0].notesAt).toBeNull();
    expect(notes[0]).toMatchObject({ id: next, error: null });
    expect(notes.map(({ id, word, error }) => [id, word, error]).sort()).toEqual(
      [
        [next, '猫', null],
        [first, '猫', 'deck'],
        [second, '猫', 'failed'],
        [third, null, 'failed'],
      ].sort(),
    );
    expect((await site.delete(`/notes/${first}`)).status).toBe(204);
    expect((await links()).notes).toHaveLength(3);
  });

  it('can be taken back before Anki has it, only by who made it', async () => {
    await linkAnki();
    const id = await sendNote();
    signedIn = other;
    expect((await site.delete(`/notes/${id}`)).status).toBe(404);
    signedIn = reader;
    expect((await site.delete(`/notes/${id}`)).status).toBe(204);
    expect((await links()).notes).toEqual([]);
  });

  it('can be taken back from an Anki that took it and never said what became of it', async () => {
    const anki = await linkAnki();
    const [lost, added] = [await sendNote(), await sendNote()];
    expect(await taken(anki)).toHaveLength(2);
    await anki.post('/notes/done', { results: [{ id: added, noteId: 1 }] });
    expect((await site.delete(`/notes/${lost}`)).status).toBe(204);
    expect((await site.delete(`/notes/${added}`)).status).toBe(404);
    expect((await links()).notes).toEqual([]);
    // It speaks after all.
    expect((await anki.post('/notes/done', { results: [{ id: lost, noteId: 2 }] })).status).toBe(204);
  });

  it('is of one reader: nobody else sends, takes or ends it', async () => {
    await linkAnki();
    const id = await sendNote();
    signedIn = other;
    const theirs = await linkAnki();
    expect((await site.post('/notes', { id, note: note() })).status).toBe(409);
    expect(await taken(theirs)).toEqual([]);
    await theirs.post('/notes/done', { results: [{ id, noteId: 1 }] });
    signedIn = reader;
    expect((await links()).notes).toMatchObject([{ id, error: null }]);
    // A page left open after somebody else signed in.
    expect((await site.post('/notes', { reader: other.id, id: randomUUID(), note: note() })).status).toBe(403);
  });

  it('needs an Anki, and room', async () => {
    expect((await site.post('/notes', { id: randomUUID(), note: note() })).status).toBe(404);
    await linkAnki();
    await TestDataSource.query(
      `INSERT INTO "AnkiOutbox" (id, user_id, note) SELECT gen_random_uuid(), $1, '{}' FROM generate_series(1, 199)`,
      [reader.id],
    );
    const last = await sendNote();
    expect((await site.post('/notes', { id: randomUUID(), note: note() })).status).toBe(409);
    // One that is there already is not one more.
    expect((await site.post('/notes', { id: last, note: note() })).status).toBe(204);
  });

  it.each([
    ['without a deck', { deck: ' ' }],
    ['without fields', { fields: {} }],
    ['with a field that is not text', { fields: { Expression: { html: 1 } } }],
    ['with too much text', { fields: { Expression: '猫'.repeat(21_000) } }],
    ['with too many files', { media: Array.from({ length: 11 }, (_, i) => ({ name: `${i}.mp3`, url: url('a.mp3') })) }],
    ['with a file of another site', { media: [{ name: 'a.mp3', url: 'https://example.com/a.mp3' }] }],
    [
      'with a file of a site that looks like ours',
      { media: [{ name: 'a.mp3', url: `${config.R2_BASE_URL}.example.com/a` }] },
    ],
    ['with a file that goes elsewhere', { media: [{ name: '../../a.mp3', url: url('a.mp3') }] }],
    ['with a program', { media: [{ name: 'a.exe', url: url('a.exe') }] }],
    ['with a page inside', { media: [{ name: 'a.html', data: 'PGI+' }] }],
  ])('is refused %s', async (_, more) => {
    await linkAnki();
    expect((await site.post('/notes', { id: randomUUID(), note: note(more) })).status).toBe(400);
  });
});

describe('the answers of every day', () => {
  const now = Date.now();
  const answered = (n: number, reviews: ImportedReview[], more: Partial<ImportedCard> = {}): ImportedCard => ({
    word: WORDS[n].text,
    reading: WORDS[n].kana,
    state: 'review',
    dueAt: now - 21 * DAY,
    days: 14,
    reviews,
    ...more,
  });
  const old: ImportedReview[] = [
    [now - 40 * DAY, 3, 4_000, 5],
    [now - 35 * DAY, 3, 4_000, 14],
  ];
  /** And the one of yesterday. */
  const late: ImportedReview[] = [...old, [now - DAY, 3, 5_000, 40]];
  const cardOf = async (n: number) =>
    (
      await TestDataSource.query('SELECT * FROM "StudyCard" WHERE user_id = $1 AND word_id = $2', [
        reader.id,
        WORDS[n].id,
      ])
    )[0];
  const answersOf = async (n: number): Promise<Array<{ origin: number; rating: number }>> =>
    TestDataSource.query(
      `SELECT r.origin, r.rating FROM "StudyReview" r JOIN "StudyCard" c ON c.id = r.card_id
        WHERE c.user_id = $1 AND c.word_id = $2 ORDER BY r.reviewed_at`,
      [reader.id, WORDS[n].id],
    );
  /** As Anki has it: on day 100 of the collection today, and its word with furigana and in bold. */
  const inAnki = (n: number, reviews: ImportedReview[], daysLeft: number): AnkiCard => ({
    word: `<b>${WORDS[n].text}</b>`,
    reading: `<div>${WORDS[n].kana}</div>`,
    type: 2,
    queue: 2,
    due: 100 + daysLeft,
    interval: reviews.at(-1)?.[3] ?? 0,
    log: reviews.map(([at, ease, ms, interval], i) => [
      at,
      ease,
      interval,
      reviews[i - 1]?.[3] ?? 0,
      2500,
      ms,
      i ? 1 : 0,
    ]),
  });
  const day0 = now - 100 * DAY;
  let anki: Anki;
  const send = (...cards: AnkiCard[]) => anki.post('/reviews', { cards, day0 });

  beforeEach(async () => {
    await storeWords(WORDS);
    const id = await sendFile(reader.id, [answered(0, old), answered(1, old)], LOOKUP);
    await bringIn(reader.id, id, LOOKUP);
    anki = await linkAnki();
  });

  it('go to the cards the reader has here, once', async () => {
    const before = await cardOf(0);
    const cards = [inAnki(0, late, 39), inAnki(2, [[now - DAY, 3, 5_000, 1]], 0)];
    const first = await send(...cards);
    expect([first.status, first.body]).toEqual([200, { cards: 1, reviews: 1 }]);
    expect(await answersOf(0)).toEqual([
      { origin: 2, rating: 3 },
      { origin: 2, rating: 3 },
      { origin: 1, rating: 3 },
    ]);
    const after = await cardOf(0);
    // Due the day Anki says.
    expect(Math.abs(after.due_at - (now + 39 * DAY))).toBeLessThan(DAY);
    expect(after.stability).toBeGreaterThan(before.stability);
    // A word they do not study here stays out.
    expect(await cardOf(2)).toBeUndefined();

    const again = await send(...cards);
    expect(again.body).toEqual({ cards: 0, reviews: 0 });
    expect(await cardOf(0)).toEqual(after);
  });

  it('leave alone a word the reader took out here', async () => {
    await actOnCards(TestDataSource, reader.id, 'remove', [`${WORDS[1].id}:${WORDS[1].kana}:reading`]);
    const removed = await cardOf(1);
    expect(removed.removed_at).not.toBeNull();
    expect((await send(inAnki(1, late, 39))).body).toEqual({ cards: 0, reviews: 0 });
    expect(await cardOf(1)).toEqual(removed);
  });

  it('do not come when the reader turned them off, nor for somebody else', async () => {
    const card = inAnki(0, late, 39);
    reader.preferences = { ...reader.preferences, ankiAddon: { reviews: false } };
    await reader.save();
    expect((await send(card)).status).toBe(403);
    signedIn = other;
    anki = await linkAnki();
    expect((await send(card)).body).toEqual({ cards: 0, reviews: 0 });
    expect(await answersOf(0)).toHaveLength(2);
  });

  it('tell the vocabulary when a word becomes known, and only then', async () => {
    await send(inAnki(0, late, 39));
    expect(requestStudyVocabulary).toHaveBeenCalledExactlyOnceWith(reader.id);
    const later: ImportedReview[] = [...late, [now - 3_600_000, 3, 5_000, 90]];
    expect((await send(inAnki(0, later, 90))).body).toEqual({ cards: 1, reviews: 1 });
    expect(requestStudyVocabulary).toHaveBeenCalledOnce();
  });

  it('refuse what is not cards', async () => {
    const many = Array.from({ length: 501 }, () => ({ word: '猫' }));
    for (const cards of ['all', [1], [{ word: 1 }], many]) {
      expect((await anki.post('/reviews', { cards })).status).toBe(400);
    }
    expect((await send()).body).toEqual({ cards: 0, reviews: 0 });
    // Nothing is known of it but its word.
    expect((await anki.post('/reviews', { cards: [{ word: WORDS[0].text, log: [[now], 'x'] }] })).body).toEqual({
      cards: 0,
      reviews: 0,
    });
  });
});

describe('the whole history', () => {
  const wish = { decksQuery: 'deck:"日本語"', wordField: 'Word', readingField: null };
  const cards = WORDS.map((word) => ({ word: word.text, reading: word.kana, type: 1, queue: 1, log: [] }));
  const importOf = async (id: string) => (await request(app).get(`/v1/user/study/imports/${id}`)).body.import;

  beforeEach(() => storeWords(WORDS));

  it.each([
    ['its FSRS and its weights', 6, { fsrs: 6, weights: usualWeights(6) }],
    // Before anybody optimises it, there are none.
    ['its FSRS', 7, { fsrs: 7 }],
    ['neither with FSRS off, whatever is left there', false, {}],
    ['the FSRS of its weights with an add-on that does not say it', undefined, { fsrs: 6, weights: usualWeights(6) }],
  ])('keeps of that Anki %s', async (_what, fsrs, expected) => {
    const anki = await linkAnki();
    await site.put('/history', { reader: reader.id, ...wish });
    const preset = fsrs === 7 ? { fsrsParams7: [] } : { fsrsParams6: usualWeights(6) };
    const { body } = await anki.post('/imports', { cards: 6, preset, retention: 88, fsrs });
    expect(body.import.settings).toEqual({ retention: 0.88, ...expected });
  });

  it('goes from the first Anki that comes for it to an import the reader confirms', async () => {
    const [desk, laptop] = [await linkAnki(), await linkAnki()];
    expect((await desk.post('/imports', { cards: 6 })).status).toBe(404);
    expect((await site.put('/history', { reader: reader.id, ...wish })).status).toBe(204);
    expect([(await desk.state()).history, (await laptop.state()).history]).toEqual([wish, wish]);

    const preset = {
      fsrsParams6: [1, 2],
      desiredRetention: 0.8,
      new: { perDay: 15, delays: [1, 10] },
      lapse: { delays: [] },
    };
    const started = await laptop.post('/imports', {
      cards: 6,
      source: 'jiten',
      preset,
      retention: 88,
      dayStartHour: 5,
    });
    expect([started.status, started.body.import]).toEqual([
      201,
      expect.objectContaining({ source: 'anki', cards: 6, received: 0, status: 'receiving' }),
    ]);
    expect(started.body.import.settings).toEqual({
      retention: 0.88,
      dayStartHour: 5,
      newPerDay: 15,
      learningSteps: [1, 10],
      relearningSteps: [],
    });
    const { id } = started.body.import;
    expect((await desk.state()).history).toBeNull();
    expect((await desk.post('/imports', { cards: 6 })).status).toBe(404);
    const histories = new Map((await links()).links.map(({ id: link, history }) => [link, history]));
    expect([histories.get(desk.id), histories.get(laptop.id)]).toEqual([null, { ...wish, import: id }]);

    expect((await desk.post(`/imports/${id}/cards`, { from: 0, cards })).status).toBe(404);
    expect((await laptop.post('/imports/999999/cards', { from: 0, cards })).status).toBe(404);
    expect((await laptop.post(`/imports/${id}/cards`, { from: 0, cards })).status).toBe(204);
    expect((await laptop.post(`/imports/${id}/check`)).status).toBe(202);
    expect(send).toHaveBeenLastCalledWith(expect.anything(), { batchId: id, step: 'check' });
    expect((await laptop.state()).history).toBeNull();
    expect((await importOf(id)).status).toBe('checking');
    // It is the reader's now.
    expect((await laptop.post(`/imports/${id}/cards`, { from: 0, cards })).status).toBe(404);
  });

  it('goes on every day from the same decks, once the reader has brought it in', async () => {
    const anki = await linkAnki();
    const words = { decksQuery: 'deck:*', wordField: 'Word', readingField: null };
    await site.put('/words', { ...words, matureIntervalDays: 21 });
    await site.put('/history', wish);
    const { id } = (await anki.post('/imports', { cards: 6 })).body.import;
    await anki.post(`/imports/${id}/cards`, { from: 0, cards });
    await anki.post(`/imports/${id}/check`);
    await checkImport(TestDataSource, id, LOOKUP);
    expect(await anki.state()).toMatchObject({ reviews: [], imported: null });
    await bringIn(reader.id, Number(id), LOOKUP);
    expect(await anki.state()).toMatchObject({ reviews: [words, wish], imported: id });
    // The same decks twice are one place.
    await site.put('/words', { ...wish, matureIntervalDays: 21 });
    expect((await anki.state()).reviews).toEqual([wish]);
  });

  it('starts over when Anki closed half way', async () => {
    const anki = await linkAnki();
    await site.put('/history', wish);
    const first = (await anki.post('/imports', { cards: 6 })).body.import.id;
    await anki.post(`/imports/${first}/cards`, { from: 0, cards: cards.slice(0, 3) });
    expect((await anki.state()).history).toEqual(wish);
    const second = (await anki.post('/imports', { cards: 6 })).body.import.id;
    expect(second).not.toBe(first);
    expect((await anki.post(`/imports/${first}/cards`, { from: 3, cards: cards.slice(3) })).status).toBe(404);
    expect((await anki.post(`/imports/${second}/cards`, { from: 0, cards })).status).toBe(204);
  });

  it('waits while the reader is busy with the cards of another app, and is not lost when they begin with them', async () => {
    const anki = await linkAnki();
    await site.put('/history', wish);
    const first = (await anki.post('/imports', { cards: 6 })).body.import.id;
    const jpdb = await request(app).post('/v1/user/study/imports').send({ source: 'jpdb', cards: 1 });
    expect(jpdb.status).toBe(201);
    expect((await anki.post(`/imports/${first}/cards`, { from: 0, cards })).status).toBe(400);
    expect((await anki.state()).history).toBeNull();

    // They left it there and never came back.
    await TestDataSource.query(`UPDATE "StudyBatch" SET updated_at = now() - interval '61 minutes' WHERE id = $1`, [
      jpdb.body.import.id,
    ]);
    expect((await anki.state()).history).toEqual(wish);
  });

  it.each([
    ['changes their mind', () => site.delete('/history')],
    ['unlinks that Anki', async () => site.delete(`/links/${(await links()).links[0].id}`)],
  ])('stops when the reader %s', async (_, stop) => {
    const anki = await linkAnki();
    await site.put('/history', wish);
    const { id } = (await anki.post('/imports', { cards: 6 })).body.import;
    await anki.post(`/imports/${id}/cards`, { from: 0, cards });
    expect((await stop()).status).toBe(204);
    expect((await importOf(id))?.status).not.toBe('receiving');
    expect((await anki.post(`/imports/${id}/check`)).status).toBeGreaterThanOrEqual(401);
  });

  it('tells the reader when there is nothing in those decks', async () => {
    const anki = await linkAnki();
    await site.put('/history', wish);
    const { id } = (await anki.post('/imports', { cards: 0 })).body.import;
    expect((await anki.post(`/imports/${id}/check`)).status).toBe(202);
    await checkImport(TestDataSource, id, LOOKUP);
    expect(await importOf(id)).toMatchObject({ status: 'ready', cards: 0, found: { words: 0, reviews: 0 } });
  });

  it('needs an Anki, and the field with the word', async () => {
    expect((await site.put('/history', wish)).status).toBe(404);
    await linkAnki();
    expect((await site.put('/history', { ...wish, wordField: '' })).status).toBe(400);
  });
});

describe('the words the reader knows', () => {
  const items = WORDS.map(({ text }, i) => ({
    noteId: i + 1,
    rawWord: text,
    intervalDays: 25,
    reps: 5,
    cardCount: 1,
  }));

  it('come with the settings of the reader, not with those of the message', async () => {
    await storeWords(WORDS);
    const anki = await linkAnki();
    expect((await anki.post('/words', { items })).status).toBe(400);
    const decksQuery = Array.from({ length: 300 }, (_, i) => `"deck:日本語::${i}"`).join(' OR ');
    const words = { decksQuery, wordField: 'Word', readingField: 'Reading', matureIntervalDays: 30 };
    await site.put('/words', words);

    const arrived = await anki.post('/words', { items, config: { matureIntervalDays: 1, decksQuery: 'x' } });
    expect(arrived.status).toBe(200);
    // Twenty-five days is not thirty.
    expect(arrived.body).toMatchObject({ matched: 6, counts: { known: 0, young: 6, learning: 0 } });
    expect((await anki.state()).words).toEqual(words);
    expect((await links()).links[0].wordsAt).toEqual(expect.any(Number));

    reader.preferences = { ...reader.preferences, ankiAddon: { words: false } };
    await reader.save();
    expect((await anki.post('/words', { items })).status).toBe(403);
  });
});

it('clears away old codes and notes every night, and nothing else', async () => {
  await linkAnki();
  const [old, live] = [await newCode(), await newCode()];
  await TestDataSource.query(`UPDATE "AnkiLinkCode" SET expires_at = now() - interval '25 hours' WHERE code = $1`, [
    old.code.replace('-', ''),
  ]);
  await TestDataSource.query(
    `INSERT INTO "AnkiOutbox" (id, user_id, note, word, created_at, done_at) VALUES
       (gen_random_uuid(), $1, '{}', 'forgotten', now() - interval '366 days', NULL),
       (gen_random_uuid(), $1, '{}', 'waiting', now() - interval '360 days', NULL),
       (gen_random_uuid(), $1, NULL, 'arrived', now() - interval '40 days', now() - interval '31 days'),
       (gen_random_uuid(), $1, NULL, 'recent', now() - interval '40 days', now() - interval '29 days')`,
    [reader.id],
  );
  await clearOldLinks(TestDataSource);
  expect(await TestDataSource.query('SELECT code FROM "AnkiLinkCode"')).toEqual([{ code: live.code.replace('-', '') }]);
  expect(await TestDataSource.query('SELECT word FROM "AnkiOutbox" ORDER BY word')).toEqual([
    { word: 'recent' },
    { word: 'waiting' },
  ]);
  expect((await links()).links).toHaveLength(1);
});
