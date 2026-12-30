import { beforeEach, describe, expect, it, vi } from 'vitest';
import { User } from '@app/models';
import { seedCoreFixtures } from '../fixtures/core';
import { request } from '../helpers/http';
import { useRawQueriesAgainstTestDb } from '../helpers/rawQuery';
import { setupTestSuite, TestDataSource } from '../helpers/setup';
import { KAO, NOMU, seedWords, TABERU, type SeedWord } from '../helpers/studyFixtures';

const { attribute, parse, search } = vi.hoisted(() => ({ attribute: vi.fn(), parse: vi.fn(), search: vi.fn() }));
vi.mock('@app/services/parser', () => ({ segmentParser: { parse, version: 'test' } }));
vi.mock('@app/services/search/segmentDocument/wordAttributionLookup', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@app/services/search/segmentDocument/wordAttributionLookup')>()),
  attributeTokensOnDemand: attribute,
}));
vi.mock('@config/elasticsearch', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@config/elasticsearch')>()),
  client: { search },
}));

import { AppDataSource } from '@config/database';
import { buildApplication } from '@config/application';
import { router } from '@config/routes';
import { AuthType } from '@app/models/ApiPermission';
import type { SlimToken } from '@app/models/Segment';
import { tokenAttributionCacheKey } from '@app/services/search/segmentDocument/wordAttribution';
import { clearDeleted } from '@app/services/study/deckChanges';
import { resetStudySourceCaches } from '@app/services/study/sources';

setupTestSuite();
useRawQueriesAgainstTestDb();

let reader: User;
let other: User;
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
const call = (method: 'get' | 'post' | 'patch' | 'delete', path = '', body?: unknown) =>
  request(app)
    [method](`/v1/user/study${path}`)
    .send(body as object);

/** Makes a deck that learns from a text. */
const addTo = (name: string, text: number) => call('post', '/decks', { name, sources: [{ kind: 'text', text }] });

const WORDS = [TABERU, NOMU, KAO];
const written = (word: SeedWord) => word.kanji?.[0] ?? '';

beforeEach(async () => {
  vi.spyOn(AppDataSource, 'transaction').mockImplementation(((run: Parameters<typeof TestDataSource.transaction>[0]) =>
    TestDataSource.transaction(run as never)) as never);
  resetStudySourceCaches();
  ({ regular: reader, kevin: other } = (await seedCoreFixtures()).users);
  signedIn = reader;
  await seedWords(WORDS);
  search.mockReset().mockResolvedValue({ aggregations: {}, hits: { hits: [] } });
  // A sentence is its words with a space between them.
  parse
    .mockReset()
    .mockImplementation(async (sentences: string[]) =>
      sentences.map((sentence) =>
        sentence.split(' ').map((s): Partial<SlimToken> => ({ s, d: s, r: s, p: '名詞', b: 0, e: s.length })),
      ),
    );
  attribute.mockReset().mockImplementation(
    async (tokens: SlimToken[]) =>
      new Map(
        tokens.flatMap((token) => {
          const word = WORDS.find((one) => written(one) === token.s);
          return word ? [[tokenAttributionCacheKey(token), word.id]] : [];
        }),
      ),
  );
});

async function start(name = '吾輩は猫である'): Promise<number> {
  const answer = await call('post', '/texts', { name });
  expect(answer.status).toBe(201);
  return answer.body.id;
}
const send = (id: number, from: number, sentences: unknown) => call('post', `/texts/${id}`, { from, sentences });
const LINES = ['食べる 飲む', '食べる', '顔', '…'];

describe('a text of the reader’s', () => {
  it('comes a stretch at a time, and says what there is to learn in it', async () => {
    const id = await start();
    expect((await send(id, 0, LINES.slice(0, 2))).body).toEqual({ sentences: 2 });
    expect((await send(id, 2, LINES.slice(2))).body).toEqual({ sentences: 4 });

    expect((await call('get', `/texts/${id}`)).body).toEqual({ words: 3, left: 3 });
  });

  it('is kept as words, never as text', async () => {
    const id = await start();
    await send(id, 0, LINES);

    const [row] = await TestDataSource.query(`SELECT * FROM "StudyText" WHERE id = $1`, [id]);

    expect(row).toEqual({
      id,
      user_id: reader.id,
      name: '吾輩は猫である',
      word_ids: [TABERU.id, NOMU.id, TABERU.id, KAO.id],
      ends: [2, 3, 4, 4],
      created_at: expect.any(Date),
    });
  });

  it('has a stretch once although the device sends it twice', async () => {
    const id = await start();
    await send(id, 0, LINES.slice(0, 2));

    expect((await send(id, 0, LINES.slice(0, 2))).body).toEqual({ sentences: 2 });

    expect((await send(id, 1, LINES.slice(2))).status).toBe(400);
    expect((await call('get', `/texts/${id}`)).body.words).toBe(2);
  });

  it('gives its words to a deck in their order, with its own name', async () => {
    // Enough to understand it is part of Plus.
    await User.update(reader.id, { tierId: 'plus' });
    await reader.reload();
    const id = await start('  猫\0  ');
    await send(id, 0, LINES);

    const some = { kind: 'text', text: id, options: { what: 'cover', amount: 80 } };
    const { body: count } = await call('post', '/sources/count', { sources: [some] });
    expect(count).toMatchObject({ left: 3, sources: [{ all: 3, left: 3, understood: 0 }] });
    expect((await addTo('Books', id)).status).toBe(201);

    const { body } = await call('get');
    expect(body.summary.decks).toMatchObject([
      {
        name: 'Books',
        sources: [
          {
            kind: 'text',
            text: { id, name: '猫' },
            words: { all: 3, total: 3, known: 0, mature: 0, young: 0, left: 3, out: 0 },
          },
        ],
      },
    ]);
    const { body: next } = await call('get', '/cards?filter=next');
    expect(next.cards.map((card: { headword: string }) => card.headword)).toEqual(['食べる', '飲む', '顔']);
  });

  it('does not grow once a deck has it, and goes away for good a month after it is taken out', async () => {
    const id = await start();
    await send(id, 0, LINES);
    await addTo('Books', id);
    const [{ sources }] = (await call('get')).body.summary.decks;

    expect((await send(id, 4, ['食べる'])).status).toBe(400);

    const texts = () => TestDataSource.query(`SELECT id FROM "StudyText" WHERE user_id = $1`, [reader.id]);
    expect((await call('delete', `/sources/${sources[0].id}`)).status).toBe(204);
    // It can still be taken back.
    expect(await texts()).toEqual([{ id }]);
    await TestDataSource.query(`UPDATE "StudySource" SET removed_at = now() - interval '31 days'`);
    await TestDataSource.query(`UPDATE "StudyText" SET created_at = now() - interval '40 days'`);
    await clearDeleted(TestDataSource);
    expect(await texts()).toEqual([]);
  });

  it('that no deck has is forgotten the next time, after a day', async () => {
    const old = await start('old');
    const used = await start('used');
    await send(used, 0, LINES);
    await addTo('Books', used);
    await TestDataSource.query(`UPDATE "StudyText" SET created_at = now() - interval '2 days'`);

    const id = await start('new');

    const rows = await TestDataSource.query(`SELECT id FROM "StudyText" WHERE user_id = $1 ORDER BY id`, [reader.id]);
    expect(rows).toEqual([{ id: used }, { id }]);
    expect((await send(old, 0, LINES)).status).toBe(404);
  });

  it('has a limit, and so does how many there are', async () => {
    const id = await start();
    await TestDataSource.query(`UPDATE "StudyText" SET ends = array_fill(0, ARRAY[39999]) WHERE id = $1`, [id]);
    expect((await send(id, 39_999, ['食べる', '飲む'])).status).toBe(400);
    expect((await send(id, 39_999, ['食べる'])).body).toEqual({ sentences: 40_000 });

    await TestDataSource.query(
      `INSERT INTO "StudyText" (user_id, name) SELECT $1, 'text ' || n FROM generate_series(2, 100) AS n`,
      [reader.id],
    );
    expect((await call('post', '/texts', { name: 'one more' })).status).toBe(400);
  });

  it('without any word of the dictionary gives nothing to a deck', async () => {
    const id = await start();
    await send(id, 0, ['hello', '…']);
    expect((await call('get', `/texts/${id}`)).body).toEqual({ words: 0, left: 0 });
    expect((await addTo('Books', id)).status).toBe(404);
  });
});

describe('what is refused', () => {
  it.each([
    ['nothing', undefined],
    ['no sentence', []],
    ['something that is not text', [1]],
    ['too many', Array.from({ length: 401 }, () => '顔')],
    ['one that never ends', ['顔'.repeat(501)]],
    ['too much at once', Array.from({ length: 50 }, () => '顔'.repeat(500))],
  ])('%s', async (_name, sentences) => {
    const id = await start();
    expect((await send(id, 0, sentences)).status).toBe(400);
    expect(parse).not.toHaveBeenCalled();
  });

  it('a text without a name, or a number that is not one', async () => {
    for (const name of [undefined, '  \0 ', 7]) expect((await call('post', '/texts', { name })).status).toBe(400);
    expect((await call('get', '/texts/x')).status).toBe(400);
    expect((await send(await start(), -1, LINES)).status).toBe(400);
  });

  it('the text of somebody else', async () => {
    const id = await start();
    await send(id, 0, LINES);
    signedIn = other;

    expect((await call('get', `/texts/${id}`)).status).toBe(404);
    expect((await send(id, 4, LINES)).status).toBe(404);
    expect((await addTo('Books', id)).status).toBe(404);
    expect((await call('post', '/sources/count', { sources: [{ kind: 'text', text: id }] })).status).toBe(404);
  });

  it('anybody who is not signed in, or a page left open by another account', async () => {
    const id = await start();
    expect((await call('post', `/texts/${id}`, { from: 0, sentences: LINES, reader: other.id })).status).toBe(403);
    signedIn = null;
    for (const [method, path] of [
      ['post', '/texts'],
      ['post', `/texts/${id}`],
      ['get', `/texts/${id}`],
    ] as const) {
      expect((await call(method, path)).status).toBe(401);
    }
  });
});
