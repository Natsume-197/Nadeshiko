import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SaidWordChange } from '@brigadasos/nadeshiko-shared/saidWords';
import type { User } from '@app/models';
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
import { loadSaidWords, replaceSaidWords } from '@app/services/search/segmentDocument/saidWords';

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
const found = (place: number, more: object) => ({ segmentId: segments[place]?.id ?? 0, start: 0, ...more }) as never;

beforeEach(async () => {
  bulkIndex.mockReset().mockResolvedValue({ succeeded: 1, failed: 0, errors: [] });
  ({ regular: reader, kevin: admin } = (await seedCoreFixtures()).users);
  signedIn = admin;
  await seedWords([SPARROW, LIVE, SORRY, NAME]);
  title = await seedTitle(['すずめ', 'すずめだ', 'すみません']);
  segments = title.segments;
  media = title.media.publicId;
  const name = { surface: 'すずめ', wordId: null, isName: true, beforeId: SPARROW.id, sure: 0.999 };
  await replaceSaidWords(TestDataSource, [title.media.id], 'v6', [
    found(0, name),
    found(1, name),
    found(2, { surface: 'すみません', wordId: SORRY.id, beforeId: LIVE.id, sure: 0.93 }),
  ]);
});

describe('what the model changed in a title', () => {
  it('says each change once, with its sentences, the doubtful ones first', async () => {
    const { body } = await list();
    const changes: SaidWordChange[] = body.changes;
    expect(
      changes.map(({ surface, before, now, isName, isDoubtful, byHand, sentences }) => ({
        surface,
        before: before?.headword,
        now: now?.headword,
        isName,
        isDoubtful,
        byHand,
        said: sentences.map(({ ja }) => ja),
      })),
    ).toEqual([
      {
        surface: 'すみません',
        before: '住む',
        now: '済みません',
        isName: false,
        isDoubtful: true,
        byHand: false,
        said: ['すみません'],
      },
      {
        surface: 'すずめ',
        before: '雀',
        now: undefined,
        isName: true,
        isDoubtful: false,
        byHand: false,
        said: ['すずめ', 'すずめだ'],
      },
    ]);
  });

  it('is only for admins', async () => {
    signedIn = reader;
    expect((await list()).status).toBe(403);
    expect((await choose({ to: 'before', places: [found(0, {})] })).status).toBe(403);
  });

  it('is put right by hand, and another model does not change it again', async () => {
    const answer = await choose({ to: 'before', places: [found(0, {}), found(1, {})] });
    expect(answer.status).toBe(200);
    expect(answer.body.changes).toContainEqual(
      expect.objectContaining({
        surface: 'すずめ',
        now: expect.objectContaining({ headword: '雀' }),
        byHand: true,
        isName: false,
      }),
    );
    expect(bulkIndex.mock.calls.flatMap(([some]) => some).map(({ id }: { id: number }) => id)).toEqual(
      expect.arrayContaining([segments[0]?.id, segments[1]?.id]),
    );

    await replaceSaidWords(TestDataSource, [title.media.id], 'v7', [
      found(0, { surface: 'すずめ', wordId: null, isName: true }),
      found(2, { surface: 'すみません', wordId: null }),
    ]);
    const said = await loadSaidWords(
      TestDataSource,
      segments.map(({ id }) => id),
    );
    expect(segments.map(({ id }) => said.get(id)?.[0]?.wordId)).toEqual([SPARROW.id, SPARROW.id, null]);
  });

  it('takes any word of the dictionary, but no name', async () => {
    const places = [found(2, {})];
    const { changes }: { changes: SaidWordChange[] } = (await choose({ to: LIVE.id, places })).body;
    expect(changes.find(({ surface }) => surface === 'すみません')?.now?.headword).toBe('住む');
    expect((await choose({ to: NAME.id, places })).status).toBe(400);
    expect((await choose({ to: 99, places })).status).toBe(400);
  });

  it('refuses what is not a place, and leaves other titles alone', async () => {
    expect((await choose({ to: 'before', places: [] })).status).toBe(400);
    expect((await choose({ to: 'before', places: [{ segmentId: 1, start: -1 }] })).status).toBe(400);
    expect((await choose({ to: 'before', places: [found(0, {})], media: 'nothing' })).status).toBe(404);

    const other = await seedTitle(['すずめ']);
    media = other.media.publicId;
    await choose({ to: 'before', places: [found(0, {})] });
    const said = await loadSaidWords(TestDataSource, [segments[0]?.id ?? 0]);
    expect(said.get(segments[0]?.id ?? 0)?.[0]?.wordId).toBeNull();
  });
});

describe('versioned model updates', () => {
  it('previews affected cards for admins and never transfers or rewrites review history', async () => {
    const { prepareRelease } = await import('@app/services/admin/modelRelease');
    const ids = segments.map((s) => s.id);
    await TestDataSource.query(
      `UPDATE "Segment" SET tokens=jsonb_build_array(jsonb_build_object('b',0,'s',CASE WHEN id=$2 THEN 'すみません' ELSE 'すずめ' END)) WHERE id=ANY($1::int[])`,
      [ids, ids[2]],
    );
    await TestDataSource.query(
      `WITH card AS (
 INSERT INTO "StudyCard"(user_id,word_id,reading,added_from,segment_id,pinned,note)
 VALUES($1,$2,'すみません','scene',$3,true,'keep') RETURNING id)
 INSERT INTO "StudyReview"(user_id,client_id,card_id,reviewed_at,interval,rating,state_before,segment_id)
 SELECT $1,gen_random_uuid(),id,now(),1,3,2,$3 FROM card`,
      [reader.id, SORRY.id, ids[2]],
    );
    const snapshot = () =>
      TestDataSource.query(
        `SELECT to_jsonb(c) card,to_jsonb(r) review FROM "StudyCard" c JOIN "StudyReview" r ON r.card_id=c.id WHERE c.user_id=$1`,
        [reader.id],
      );
    const before = await snapshot();
    expect(before).toHaveLength(1);
    const words = [found(2, { surface: 'すみません', wordId: null, beforeId: LIVE.id, sure: 0.999 })];
    const preview = await prepareRelease(TestDataSource, [title.media.id], 'v2', words);
    expect((await list()).body.release).toMatchObject({
      status: 'preview',
      version: 'v2',
      changes: expect.arrayContaining([
        expect.objectContaining({ before: SORRY.id, after: null, reviewed: 1, personal: 1 }),
      ]),
    });
    expect(await snapshot()).toEqual(before);
    await expect(prepareRelease(TestDataSource, [title.media.id], 'v3', words, preview.id)).rejects.toThrow('Preview');
    await prepareRelease(TestDataSource, [title.media.id], 'v2', words, preview.id);
    expect(await snapshot()).toEqual(before);
    expect((await list()).body.release.status).toBe('indexing');
  });
});

describe('admin model catalog', () => {
  it('includes titles outside the admin’s decks and keeps the catalog private', async () => {
    const titles = () => request(app).get('/v1/admin/said-words/titles');
    expect((await titles()).body.titles).toContainEqual(expect.objectContaining({ publicId: media, corrections: 3 }));
    signedIn = reader;
    expect((await titles()).status).toBe(403);
  });
});

import { AppDataSource } from '@config/database';
import { client } from '@config/elasticsearch';
import * as modelInputs from '@app/services/admin/modelPrompts';
describe('PC scoring queue', () => {
  const path = '/v1/admin/said-words/jobs';
  const action = (action: string, body: object = {}) =>
    request(app)
      .post(path)
      .send({ action, ...body });
  const worker = (token: string, action: string, body: object = {}) =>
    request(app)
      .post('/v1/model-worker')
      .set('X-Model-Worker', token)
      .send({ action, ...body });
  it('queues a durable selection, skips duplicates, and cancels only unfinished members', async () => {
    const transaction = vi
      .spyOn(AppDataSource, 'transaction')
      .mockImplementation(TestDataSource.transaction.bind(TestDataSource));
    const other = await seedTitle(['すずめ']);
    await TestDataSource.query(`UPDATE "Segment" SET tokens='[{"b":0,"s":"すずめ"}]' WHERE media_id=ANY($1::int[])`, [
      [title.media.id, other.media.id],
    ]);
    const input = vi.spyOn(modelInputs, 'prompts').mockResolvedValue([
      {
        sid: segments[0]?.id ?? 0,
        id: SPARROW.id,
        m: title.media.id,
        s: 'すずめ',
        ja: '',
        en: '',
        b: 0,
        opts: [SPARROW.id],
      },
    ]);
    try {
      const { token } = (await action('register', { name: 'worker' })).body;
      const selection = { version: 'v1', media: [media, media, other.media.publicId, 'unknown'] };
      expect((await action('queueRun', { ...selection, version: 'v2' })).status).toBe(400);
      const result = await action('queueRun', selection);
      expect(result.body).toMatchObject({ queued: 2, skipped: 1 });
      const { runId } = result.body;
      expect((await action('queueRun', selection)).body.queued).toBe(0);
      expect(input).not.toHaveBeenCalled();
      await action('pauseRun', { runId });
      expect((await worker(token, 'poll')).body.idle).toBe(true);
      await action('resumeRun', { runId });
      expect((await worker(token, 'poll', { version: 'v2' })).body.idle).toBe(true);
      const { ticket } = (await worker(token, 'poll')).body;
      expect(ticket).toBeTruthy();
      expect(input).toHaveBeenCalledTimes(1);
      await action('cancelRun', { runId });
      expect((await worker(token, 'submit', { ticket, scores: [[0, 1]] })).body.stale).toBe(true);
      const jobs = (await request(app).get(path)).body.jobs.filter((j: { runId: string }) => j.runId === runId);
      expect(jobs.map((j: { status: string }) => j.status)).toEqual(['cancelled', 'cancelled']);
      expect(bulkIndex).not.toHaveBeenCalled();
    } finally {
      input.mockRestore();
      transaction.mockRestore();
    }
  });
  it.each(['approve', 'reject'])('requires admin to %s the exact preview', async (decision) => {
    const transaction = vi
      .spyOn(AppDataSource, 'transaction')
      .mockImplementation(TestDataSource.transaction.bind(TestDataSource));
    const refresh = vi.spyOn(client.indices, 'refresh').mockResolvedValue({} as never);
    const ids = segments.map((s) => s.id);
    await TestDataSource.query(
      `UPDATE "Segment" SET tokens=jsonb_build_array(jsonb_build_object('b',0,'s',CASE WHEN id=$2 THEN 'すみません' ELSE 'すずめ' END)) WHERE id=ANY($1::int[])`,
      [ids, ids[2]],
    );
    const input = vi.spyOn(modelInputs, 'prompts').mockResolvedValue(
      ids.map((sid, i) => ({
        sid,
        id: i === 2 ? LIVE.id : SPARROW.id,
        s: i === 2 ? 'すみません' : 'すずめ',
        b: 0,
        ja: '',
        en: '',
        m: title.media.id,
        opts: [i === 2 ? LIVE.id : SPARROW.id, SORRY.id],
      })),
    );
    try {
      const { token } = (await action('register', { name: 'PC' })).body;
      expect((await worker('bad', 'poll')).status).toBe(401);
      const { id } = (await action('queue', { media })).body;
      expect(id).toBeTruthy();
      expect((await action('queue', { media })).status).toBe(400);
      const first = (await worker(token, 'poll')).body;
      expect(first.items).toHaveLength(3);
      await action('pause', { id });
      expect((await worker(token, 'submit', { ticket: first.ticket })).body.stale).toBe(true);
      await action('resume', { id });
      const { ticket } = (await worker(token, 'poll')).body;
      expect((await worker(token, 'submit', { ticket, scores: [] })).status).toBe(400);
      const result = await worker(token, 'submit', {
        ticket,
        scores: [
          [1, 0.997],
          [1, 0.9969],
          [2, 1],
        ],
      });
      expect(result.body).toMatchObject({ complete: true });
      const preview = (await list()).body.release.id;
      const status = (await request(app).get(path)).body;
      expect(status.jobs[0]).toMatchObject({ id, status: 'review', release: preview });
      expect(JSON.stringify(status)).not.toContain(token);
      expect(bulkIndex).not.toHaveBeenCalled();
      signedIn = reader;
      expect((await action(decision, { id, preview })).status).toBe(403);
      signedIn = admin;
      expect((await action(decision, { id, preview: preview + 1 })).status).toBe(400);
      bulkIndex.mockResolvedValue({ succeeded: 3, failed: 0 });
      expect((await action(decision, { id, preview })).status).toBe(200);
      expect((await list()).body.release?.status).toBe(decision === 'approve' ? 'active' : undefined);
      expect(refresh).toHaveBeenCalledTimes(decision === 'approve' ? 1 : 0);
      await action('revoke', { id: status.workers[0].id });
      expect((await worker(token, 'poll')).status).toBe(401);
    } finally {
      transaction.mockRestore();
      refresh.mockRestore();
      input.mockRestore();
    }
  });
});
