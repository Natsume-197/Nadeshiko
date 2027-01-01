import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest';
import type {
  ModelTitle,
  ModelVersion,
  SaidWordChange,
  SaidWordsOfTitle,
} from '@brigadasos/nadeshiko-shared/saidWords';
import type { User } from '@app/models';
import { WordModelCounts1802800000000 } from '../../db/migrations/1802800000000-word-model-counts';
import { seedCoreFixtures } from '../fixtures/core';
import { request } from '../helpers/http';
import { useRawQueriesAgainstTestDb } from '../helpers/rawQuery';
import { setupTestSuite, TestDataSource } from '../helpers/setup';
import { type SeedWord, seedTitle, seedWords } from '../helpers/studyFixtures';

const bulkIndex = vi.hoisted(() => vi.fn());
vi.mock('@app/services/search/segmentDocument/SegmentIndexer', () => ({ SegmentIndexer: { bulkIndex } }));

import { buildApplication } from '@config/application';
import { router } from '@config/routes';
import { AuthType } from '@app/models/ApiPermission';
import * as modelInputs from '@app/services/admin/modelPrompts';
import {
  claimBatch,
  failBatch,
  keepAnswers,
  type ModelWord,
  publishTitle,
  putOff,
  queueNewTitles,
  resumeReading,
  saveBatch,
  saveReading,
  titleToPublish,
} from '@app/services/admin/modelReading';
import { countChanges, stopTitles, takeLessons } from '@app/services/admin/modelTitles';
import { loadSaidWords } from '@app/services/search/segmentDocument/saidWords';
import { AppDataSource } from '@config/database';
import { client } from '@config/elasticsearch';

setupTestSuite();
useRawQueriesAgainstTestDb();

const SPARROW: SeedWord = { id: 1373560, kanji: ['雀'], kana: ['すずめ'], gloss: 'sparrow' };
const LIVE: SeedWord = { id: 1334000, kanji: ['住む'], kana: ['すむ'], gloss: 'to live' };
const SORRY: SeedWord = { id: 1295000, kanji: ['済みません'], kana: ['すみません'], gloss: 'excuse me' };
const NAME: SeedWord = { id: 5710975, kanji: ['鈴芽'], kana: ['すずめ'], source: 'jmnedict' };

let signedIn: User;
let admin: User;
let reader: User;
let title: Awaited<ReturnType<typeof seedTitle>>;
let segments: Array<{ id: number }>;
let media: string;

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
const list = () => request(app).get('/v1/admin/said-words').query({ media, locale: 'en' });
const choose = (body: object) =>
  request(app)
    .post('/v1/admin/said-words')
    .send({ media, locale: 'en', ...body });
const at = (place: number) => ({ segmentId: segments[place]?.id ?? 0, start: 0 });
const found = (place: number, more: Omit<ModelWord, 'segmentId' | 'start'>): ModelWord => ({ ...at(place), ...more });
const wordsAt = async () => {
  const said = await loadSaidWords(
    TestDataSource,
    segments.map(({ id }) => id),
  );
  return segments.map(({ id }) => said.get(id)?.[0]?.wordId);
};
const told = ({ surface, before, now, isName, byHand, sentences }: SaidWordChange) => ({
  surface,
  before: before?.headword,
  now: now?.headword,
  isName,
  byHand,
  said: sentences.map(({ ja }) => ja),
});

const A_NAME = { surface: 'すずめ', wordId: null, isName: true, beforeId: SPARROW.id, sure: 0.999 };
const NOT_SURE = { surface: 'すみません', wordId: SORRY.id, beforeId: LIVE.id, sure: 0.93 };
/** What a version finds in the title, as `media:said-words` puts it in place. */
const read = async (version: string, words: ModelWord[]) => {
  await TestDataSource.transaction((tx) => saveReading(tx, title.media.id, version, words));
  await publishTitle(TestDataSource, title.media.id);
};

/** What another version says of it, only to be compared. */
const compare = (version: string, words: ModelWord[]) =>
  TestDataSource.transaction((tx) => keepAnswers(tx, title.media.id, version, words));

let spies: Array<{ mockRestore: () => void }>;
beforeEach(async () => {
  bulkIndex
    .mockReset()
    .mockImplementation(async (some: unknown[]) => ({ succeeded: some.length, failed: 0, errors: [] }));
  spies = [
    vi.spyOn(client.indices, 'refresh').mockResolvedValue({} as never),
    vi.spyOn(AppDataSource, 'transaction').mockImplementation(TestDataSource.transaction.bind(TestDataSource)),
  ];
  ({ regular: reader, kevin: admin } = (await seedCoreFixtures()).users);
  signedIn = admin;
  await seedWords([SPARROW, LIVE, SORRY, NAME]);
  title = await seedTitle(['すずめ', 'すずめだ', 'すみません']);
  segments = title.segments;
  media = title.media.publicId;
  await TestDataSource.query(
    `UPDATE "Segment" SET tokens = jsonb_build_array(jsonb_build_object('b', 0, 's', CASE WHEN id = $2 THEN 'すみません' ELSE 'すずめ' END))
      WHERE media_id = $1`,
    [title.media.id, segments[2]?.id],
  );
  await read('v1', [found(0, A_NAME), found(1, A_NAME), found(2, NOT_SURE)]);
  bulkIndex.mockClear();
});
// Only its own: the helper's one of `query` is for the whole file.
afterEach(() => {
  for (const spy of spies) spy.mockRestore();
});

const DOUBT = {
  surface: 'すみません',
  before: '住む',
  now: '済みません',
  isName: false,
  byHand: false,
  said: ['すみません'],
};

describe('what the model found in a title', () => {
  it('is changed where it is sure, and only told as a doubt where it is not', async () => {
    const { body } = await list();
    expect(body.changes.map(told)).toEqual([
      { surface: 'すずめ', before: '雀', now: undefined, isName: true, byHand: false, said: ['すずめ', 'すずめだ'] },
    ]);
    expect(body.doubts.map(told)).toEqual([DOUBT]);
    expect(await wordsAt()).toEqual([null, null, undefined]);
  });

  it('is only for admins', async () => {
    signedIn = reader;
    expect((await list()).status).toBe(403);
    expect((await choose({ to: 'before', places: [at(0)] })).status).toBe(403);
  });

  it('is put right by hand, and another model does not change it again', async () => {
    const answer = await choose({ to: 'before', places: [at(0), at(1)] });
    expect(answer.status).toBe(200);
    expect(answer.body.changes.map(told)).toEqual([
      { surface: 'すずめ', before: '雀', now: '雀', isName: false, byHand: true, said: ['すずめ', 'すずめだ'] },
    ]);
    expect(bulkIndex.mock.calls.flatMap(([some]) => some).map(({ id }: { id: number }) => id)).toEqual(
      expect.arrayContaining([segments[0]?.id, segments[1]?.id]),
    );

    await read('v2', [
      found(0, A_NAME),
      found(1, { ...A_NAME, sure: 0.95 }),
      found(2, { ...NOT_SURE, wordId: null, sure: 1 }),
    ]);
    expect(await wordsAt()).toEqual([SPARROW.id, SPARROW.id, null]);
    expect((await list()).body.doubts).toEqual([]);
  });

  it('is changed too in a doubt when an admin agrees with it', async () => {
    const { body } = await choose({ to: 'v1', places: [at(2)] });
    expect(body.doubts).toEqual([]);
    expect(body.changes.map(told)).toContainEqual({ ...DOUBT, byHand: true });
    expect(await wordsAt()).toEqual([null, null, SORRY.id]);
    expect(bulkIndex).toHaveBeenCalledTimes(1);
  });

  it('keeps the word of a doubt that an admin leaves as it is, and no model doubts it again', async () => {
    const { body } = await choose({ to: 'before', places: [at(2)] });
    expect(body.doubts).toEqual([]);
    expect(body.changes.map(told)).toContainEqual({ ...DOUBT, now: '住む', byHand: true });

    await read('v2', [found(2, NOT_SURE)]);
    expect((await list()).body.doubts).toEqual([]);
    expect(await wordsAt()).toEqual([undefined, undefined, LIVE.id]);
  });

  it('takes any word of the dictionary, but no name', async () => {
    const places = [at(2)];
    const { changes }: { changes: SaidWordChange[] } = (await choose({ to: SPARROW.id, places })).body;
    expect(changes.find(({ surface }) => surface === 'すみません')?.now?.headword).toBe('雀');
    expect((await choose({ to: NAME.id, places })).status).toBe(400);
    expect((await choose({ to: 99, places })).status).toBe(400);
  });

  it('refuses what is not a place, and leaves other titles alone', async () => {
    expect((await choose({ to: 'before', places: [] })).status).toBe(400);
    expect((await choose({ to: 'before', places: [{ segmentId: 1, start: -1 }] })).status).toBe(400);
    expect((await choose({ to: 'now', places: [at(2)] })).status).toBe(400);
    expect((await choose({ to: 'v7', places: [at(2)] })).status).toBe(400);
    expect((await choose({ to: 'before', places: [at(0)], media: 'nothing' })).status).toBe(404);

    const other = await seedTitle(['すずめ']);
    media = other.media.publicId;
    await choose({ to: 'before', places: [at(0), at(2)] });
    expect(await wordsAt()).toEqual([null, null, undefined]);
    media = title.media.publicId;
    expect((await list()).body.doubts).toHaveLength(1);
  });

  it('is refused whole when the title is not cut in words as when it was read', async () => {
    await TestDataSource.query(`UPDATE "Segment" SET tokens = '[{"b": 0, "s": "すず"}]' WHERE id = $1`, [
      segments[0]?.id,
    ]);
    await expect(read('v2', [found(0, A_NAME)])).rejects.toThrow('read it again');
    expect(await wordsAt()).toEqual([null, null, undefined]);

    await read('v2', []);
    expect(await wordsAt()).toEqual([undefined, undefined, undefined]);
  });
});

describe('two versions of the model', () => {
  const differences = async () => {
    const { comparison }: SaidWordsOfTitle = (await list()).body;
    return comparison?.differences.map(({ surface, says, sentences }) => ({
      surface,
      says: says.map(({ version, word, isName, isDoubt }) =>
        [version, word?.headword ?? (isName ? 'a name' : 'nothing'), ...(isDoubt ? ['not sure'] : [])].join(' '),
      ),
      said: sentences.map(({ ja }) => ja),
    }));
  };

  it('are compared where one is sure and they do not agree, and nothing in use changes', async () => {
    expect((await list()).body).toMatchObject({ version: 'v1', comparison: null });
    await compare('v0', [
      found(1, { ...A_NAME, isName: false, sure: 0.95 }),
      found(2, { ...NOT_SURE, wordId: null, sure: 1 }),
    ]);
    // The last one is a doubt of the version in use, and is told with them.
    expect(await differences()).toEqual([
      { surface: 'すずめ', says: ['v1 a name', 'v0 雀'], said: ['すずめ'] },
      { surface: 'すずめ', says: ['v1 a name', 'v0 nothing not sure'], said: ['すずめだ'] },
    ]);
    expect(await wordsAt()).toEqual([null, null, undefined]);
    expect(bulkIndex).not.toHaveBeenCalled();
    await compare('v0', [found(0, { ...A_NAME, sure: 0.95 }), found(1, A_NAME)]);
    expect(await differences()).toEqual([]);
  });

  it('are settled by the one that an admin says is right, also when it changes nothing', async () => {
    await compare('v0', [found(1, A_NAME)]);
    expect(await differences()).toHaveLength(1);
    const { body } = await choose({ to: 'v0', places: [at(0)] });
    expect(body.comparison.differences).toEqual([]);
    expect(await wordsAt()).toEqual([SPARROW.id, null, undefined]);
  });

  it('are told with how much they agree with the admins, and what they decided is kept as a lesson', async () => {
    const versions = async () => {
      const { body } = await request(app).get('/v1/admin/said-words/titles');
      return [
        body.decided,
        ...body.versions.map((one: Record<string, unknown>) => [one.version, one.judged, one.right]),
      ];
    };
    await compare('v0', [found(0, A_NAME)]);
    expect(await versions()).toEqual([0, ['v1', 0, 0], ['v0', 0, 0]]);
    await choose({ to: 'v1', places: [at(0), at(1), at(2)] });
    expect(await versions()).toEqual([3, ['v1', 3, 3], ['v0', 3, 1]]);
    // Only the last word on each place counts, and the earlier one is not lost.
    await choose({ to: 'before', places: [at(2)] });
    expect(await versions()).toEqual([3, ['v1', 3, 2], ['v0', 3, 2]]);
    const kept = await TestDataSource.query(
      'SELECT user_id, word_id, answers FROM "SegmentWordDecision" WHERE segment_id = $1 ORDER BY id',
      [segments[2]?.id],
    );
    const answers = { v0: null, v1: { wordId: SORRY.id, isName: false, sure: 0.93 } };
    expect(kept).toEqual([
      { user_id: admin.id, word_id: SORRY.id, answers },
      { user_id: admin.id, word_id: LIVE.id, answers },
    ]);

    const lessons = await takeLessons(TestDataSource, 'v2');
    expect(lessons).toHaveLength(3);
    expect(lessons[1]).toMatchObject({ ja: '【すずめ】だ', s: 'すずめ', before: SPARROW.id, a: null, isName: true });
    await compare('v2', []);
    expect(await versions()).toEqual([3, ['v2', 0, 0], ['v1', 3, 2], ['v0', 3, 2]]);
  });

  it('do not take what was said of a sentence with it when the sentence goes', async () => {
    await choose({ to: 'before', places: [at(1)] });
    await TestDataSource.query('DELETE FROM "Segment" WHERE id = $1', [segments[1]?.id]);
    const [kept] = await TestDataSource.query('SELECT segment_id, sentence FROM "SegmentWordDecision"');
    expect(kept).toEqual({ segment_id: null, sentence: 'すずめだ' });
  });
});

describe('the titles', () => {
  const PATH = '/v1/admin/said-words/titles';
  const titles = () => request(app).get(PATH);
  const progress = () => request(app).get(`${PATH}/progress`);
  const run = (...ids: string[]) => request(app).post(`${PATH}/run`).send({ media: ids });
  const stop = () => request(app).post(`${PATH}/stop`);
  const queue = () => queueNewTitles(TestDataSource);
  const one = async (id = media): Promise<ModelTitle | undefined> =>
    (await titles()).body.titles.find(({ publicId }: ModelTitle) => publicId === id);
  /** Everything came in long ago, and `of` has sentences that the model has not read. */
  const grow = async (of: number) => {
    await TestDataSource.query('UPDATE "WordModelTitle" SET sentences = sentences - 1 WHERE media_id = $1', [of]);
    await TestDataSource.query(`UPDATE "WordModelReading" SET digest = 'of fewer sentences' WHERE media_id = $1`, [of]);
  };
  const settle = () => TestDataSource.query(`UPDATE "Segment" SET created_at = now() - interval '1 hour'`);
  const addTitle = async () => {
    const other = await seedTitle(['すずめ']);
    await TestDataSource.query(`UPDATE "Segment" SET tokens = '[]' WHERE media_id = $1`, [other.media.id]);
    await settle();
    return other.media;
  };
  const take = async () => {
    const batch = await claimBatch(TestDataSource);
    if (!batch || !('ticket' in batch)) throw new Error('Expected something to ask');
    return batch;
  };
  const question = (place: number, id: number) => ({
    ...{ sid: segments[place]?.id ?? 0, m: title.media.id, b: 0, s: place === 2 ? 'すみません' : 'すずめ', id },
    ...{ opts: [LIVE.id, SPARROW.id, SORRY.id], ja: '', en: '', who: [] },
  });
  let asks: MockInstance<typeof modelInputs.prompts>;
  beforeEach(async () => {
    asks = vi
      .spyOn(modelInputs, 'prompts')
      .mockImplementation(async () => [question(0, SPARROW.id), question(1, SPARROW.id), question(2, LIVE.id)]);
    spies.push(asks);
    await settle();
  });

  it('are told with as much as their page has, and are unread when there is something new in them', async () => {
    expect(await one()).toMatchObject({ state: 'read', changes: 1, sentences: expect.any(Number) });
    expect((await titles()).body.problem).toBe('unconnected');

    const other = await seedTitle(['すずめ']);
    expect(await one(other.media.publicId)).toBeUndefined();
    const { publicId } = await addTitle();
    expect(await one(publicId)).toMatchObject({ state: 'unread', changes: 0 });

    await TestDataSource.query(`UPDATE "WordModelTitle" SET version = 'v0' WHERE media_id = $1`, [title.media.id]);
    expect(await one()).toMatchObject({ state: 'unread' });
  });

  describe('have kept with them how much was found', () => {
    const kept = async () => {
      const { body } = await titles();
      const versions = body.versions.map(({ version, changes, doubts }: ModelVersion) => [version, changes, doubts]);
      return { changes: body.titles[0]?.changes, versions };
    };

    it('as their page tells it, after each reading and each decision', async () => {
      expect(await kept()).toEqual({ changes: 1, versions: [['v1', 1, 1]] });
      await choose({ to: 'v1', places: [at(2)] });
      await choose({ to: 'before', places: [at(0)] });
      expect((await list()).body.changes).toHaveLength(3);
      // What a version said stays the same whatever an admin decides.
      expect(await kept()).toEqual({ changes: 3, versions: [['v1', 1, 1]] });

      const withV0 = (...found: number[]) => ({
        changes: 3,
        versions: [
          ['v1', 1, 1],
          ['v0', ...found],
        ],
      });
      await compare('v0', [found(0, A_NAME), found(1, A_NAME), found(2, NOT_SURE)]);
      expect(await kept()).toEqual(withV0(1, 1));
      await compare('v0', []);
      expect(await kept()).toEqual(withV0(0, 0));
    });

    it('and not what is in a hidden sentence, once the figures of the title are refreshed', async () => {
      await choose({ to: 'v1', places: [at(2)] });
      expect(await kept()).toMatchObject({ changes: 2 });
      await TestDataSource.query(`UPDATE "Segment" SET status = 'HIDDEN' WHERE id = $1`, [segments[2]?.id]);
      await countChanges(TestDataSource, title.media.id);
      expect((await list()).body.changes).toHaveLength(1);
      expect(await kept()).toMatchObject({ changes: 1 });
    });

    it('without getting in the way of a reading that is being kept', async () => {
      await TestDataSource.transaction('REPEATABLE READ', async (tx) => {
        await tx.query('SELECT 1 FROM "WordModelTitle"');
        await countChanges(TestDataSource, title.media.id);
        await saveReading(tx, title.media.id, 'v1', [found(0, A_NAME), found(2, { ...NOT_SURE, sure: 0.999 })]);
      });
      expect(await kept()).toEqual({ changes: 2, versions: [['v1', 2, 0]] });
    });

    it('so the list does not go through every word of every title', async () => {
      await TestDataSource.query('UPDATE "WordModelTitle" SET changes = 7 WHERE media_id = $1', [title.media.id]);
      await TestDataSource.query('UPDATE "WordModelReading" SET changes = 8, doubts = 9 WHERE media_id = $1', [
        title.media.id,
      ]);
      expect(await kept()).toEqual({ changes: 7, versions: [['v1', 8, 9]] });
    });

    it('also what was found before it was kept', async () => {
      await compare('v0', [found(0, A_NAME)]);
      await choose({ to: 'v1', places: [at(2)] });
      const before = await kept();
      expect(before).toEqual({
        changes: 2,
        versions: [
          ['v1', 1, 1],
          ['v0', 1, 0],
        ],
      });

      const migration = new WordModelCounts1802800000000();
      const runner = TestDataSource.createQueryRunner();
      try {
        await runner.startTransaction();
        await migration.down(runner);
        await migration.up(runner);
        await runner.commitTransaction();
      } finally {
        await runner.release();
      }
      expect(await kept()).toEqual(before);
    });
  });

  it('are only for admins', async () => {
    signedIn = reader;
    for (const asked of [titles(), progress(), run(media), stop()]) expect((await asked).status).toBe(403);
    expect(await claimBatch(TestDataSource)).toBeNull();
  });

  it('are run by an admin in the order they are asked for, and only once', async () => {
    const other = await addTitle();
    expect((await run()).status).toBe(400);
    expect((await run('not a title')).status).toBe(400);
    const { body } = await run(other.publicId, media);
    expect(body.titles.map(({ publicId, state }: ModelTitle) => [publicId, state])).toEqual(
      expect.arrayContaining([
        [other.publicId, 'waiting'],
        [media, 'waiting'],
      ]),
    );
    asks.mockResolvedValueOnce([]);
    expect(await claimBatch(TestDataSource)).toEqual({ mediaId: other.id });

    expect(body.run).toEqual({ titles: 2, done: 0, sentences: expect.any(Number), left: body.run.sentences });
    const { run: now, titles: moving } = (await progress()).body;
    expect(now).toMatchObject({ titles: 2, done: 0, left: expect.any(Number) });
    expect(now.left).toBeLessThan(now.sentences);
    expect(moving).toContainEqual(expect.objectContaining({ publicId: other.publicId, state: 'reading' }));

    // One that was read is asked again, and asking again for what is being read changes nothing.
    const { ticket, items } = await take();
    expect(items).toHaveLength(3);
    await run(media);
    expect(await one()).toMatchObject({ state: 'reading' });
    expect(
      await saveBatch(TestDataSource, ticket, [
        [2, 1],
        [2, 1],
        [0, 1],
      ]),
    ).toBe(true);
  });

  it('stop when an admin says so, and what was read stays', async () => {
    const other = await addTitle();
    await run(media, other.publicId);
    const { ticket } = await take();
    const { body } = await stop();
    expect(Object.fromEntries(body.titles.map((each: ModelTitle) => [each.publicId, each.state]))).toEqual({
      [media]: 'read',
      [other.publicId]: 'unread',
    });
    expect(body.run).toBeNull();
    expect(await saveBatch(TestDataSource, ticket, [])).toBe(false);
    // What an admin stopped does not start by itself.
    await queue();
    expect(await claimBatch(TestDataSource)).toBeNull();
    expect(await one()).toMatchObject({ state: 'read', changes: 1 });
  });

  it('wait while the model does not answer, and are told why', async () => {
    await run(media);
    await putOff(TestDataSource, (await take()).ticket, 'offline');
    expect(await one()).toMatchObject({ state: 'waiting' });
    const problem = async () =>
      (await TestDataSource.query('SELECT problem FROM "WordModelTitle" WHERE media_id = $1', [title.media.id]))[0];
    expect(await problem()).toEqual({ problem: 'offline' });
    await stopTitles(TestDataSource, 'key');
    expect(await one()).toMatchObject({ state: 'read', changes: 1 });
    expect(await problem()).toEqual({ problem: 'key' });
    await queue();
    expect(await claimBatch(TestDataSource)).toBeNull();
    await run(media);
    expect(await problem()).toEqual({ problem: null });
    expect((await take()).items).toHaveLength(3);
  });

  it('are read by themselves when they grow, once their sentences are in, and put in place', async () => {
    await queue();
    expect(await claimBatch(TestDataSource)).toBeNull();
    await grow(title.media.id);
    await TestDataSource.query('UPDATE "Segment" SET created_at = now() WHERE id = $1', [segments[0]?.id]);
    expect(await one()).toMatchObject({ state: 'unread' });
    await queue();
    expect(await claimBatch(TestDataSource)).toBeNull();
    await settle();
    await queue();
    expect(await one()).toMatchObject({ state: 'waiting' });

    const { ticket, items, dictionary } = await take();
    expect(items).toHaveLength(3);
    expect(dictionary).toContainEqual({ id: SPARROW.id, h: '雀', r: 'すずめ', g: 'sparrow', uk: false });
    expect(await one()).toMatchObject({ state: 'reading', progress: 0 });
    expect(await claimBatch(TestDataSource)).toBeNull();

    // The places of its options, then "a name" and "no word".
    await expect(saveBatch(TestDataSource, ticket, [[1, 1]])).rejects.toThrow('did not answer everything');
    const wrong = [5, 1, 1].map((choice) => [choice, 1]);
    await expect(saveBatch(TestDataSource, ticket, wrong)).rejects.toThrow('not there');
    const answers = [
      [2, 0.997],
      [3, 0.9969],
      [0, 1],
    ];
    expect(await saveBatch(TestDataSource, ticket, answers)).toBe(true);
    expect(await one()).toMatchObject({ state: 'reading', progress: 1 });
    expect(bulkIndex).not.toHaveBeenCalled();

    expect(await titleToPublish(TestDataSource)).toBe(title.media.id);
    bulkIndex.mockResolvedValueOnce({ succeeded: 0, failed: 3 });
    await expect(publishTitle(TestDataSource, title.media.id)).rejects.toThrow('could not be sent to search');
    expect(await titleToPublish(TestDataSource)).toBe(title.media.id);
    await publishTitle(TestDataSource, title.media.id);
    expect(await titleToPublish(TestDataSource)).toBeNull();

    expect(await one()).toMatchObject({ state: 'read', changes: 1 });
    expect(await claimBatch(TestDataSource)).toBeNull();
    expect(await wordsAt()).toEqual([SORRY.id, undefined, undefined]);
    const { doubts } = (await list()).body;
    expect(doubts.map(told)).toEqual([
      { surface: 'すずめ', before: '雀', now: undefined, isName: true, byHand: false, said: ['すずめだ'] },
    ]);
  });

  it('are put in place without reading them again when the version was read before it was in use', async () => {
    await read('v0', []);
    expect(await wordsAt()).toEqual([undefined, undefined, undefined]);
    expect(await one()).toMatchObject({ state: 'unread' });
    await run(media);
    expect(await claimBatch(TestDataSource)).toEqual({ mediaId: title.media.id });
    await publishTitle(TestDataSource, title.media.id);
    expect(asks).not.toHaveBeenCalled();
    expect(await one()).toMatchObject({ state: 'read', changes: 1 });
    expect(await wordsAt()).toEqual([null, null, undefined]);

    await read('v0', []);
    await TestDataSource.query(`UPDATE "Segment" SET content = 'すずめよ' WHERE id = $1`, [segments[1]?.id]);
    await run(media);
    expect((await take()).items).toHaveLength(3);
  });

  it('go on where they were when the server is closed, and are only tried again by hand when they fail', async () => {
    await grow(title.media.id);
    await queue();
    const closed = await take();
    await resumeReading(TestDataSource);
    const { ticket } = await take();
    expect(asks).toHaveBeenCalledTimes(1);
    expect(await saveBatch(TestDataSource, closed.ticket, [])).toBe(false);
    await failBatch(TestDataSource, ticket);
    expect(await one()).toMatchObject({ state: 'failed', changes: 1 });
    expect(await claimBatch(TestDataSource)).toBeNull();
    await queue();
    expect(await claimBatch(TestDataSource)).toBeNull();
    expect((await run(media)).body.titles[0]).toMatchObject({ publicId: media, state: 'waiting' });
    expect((await take()).items).toHaveLength(3);
  });

  it('are read from the start when their sentences change meanwhile, whatever was left of before', async () => {
    await grow(title.media.id);
    await queue();
    const { ticket } = await take();
    await TestDataSource.query(`UPDATE "Segment" SET content = 'すずめよ' WHERE id = $1`, [segments[1]?.id]);
    const answers = [2, 2, 2].map((choice) => [choice, 1]);
    expect(await saveBatch(TestDataSource, ticket, answers)).toBe(true);
    expect(await one()).toMatchObject({ state: 'waiting' });
    expect(await wordsAt()).toEqual([null, null, undefined]);
    await TestDataSource.query(`INSERT INTO "WordModelBatch" VALUES ($1, 0, '[]')`, [title.media.id]);
    expect((await take()).items).toHaveLength(3);
    expect(asks).toHaveBeenCalledTimes(2);
  });

  it('do not stop the others when one cannot be prepared or has nothing to ask', async () => {
    const other = await addTitle();
    await run(other.publicId, media);
    asks.mockResolvedValueOnce([]).mockRejectedValueOnce(new Error('broken'));
    expect(await claimBatch(TestDataSource)).toEqual({ mediaId: other.id });
    await publishTitle(TestDataSource, other.id);
    expect(await claimBatch(TestDataSource)).toMatchObject({ mediaId: title.media.id, error: expect.any(Error) });
    expect(await claimBatch(TestDataSource)).toBeNull();
    expect(await one()).toMatchObject({ state: 'failed' });
    expect(await one(other.publicId)).toMatchObject({ state: 'read' });
  });
});
