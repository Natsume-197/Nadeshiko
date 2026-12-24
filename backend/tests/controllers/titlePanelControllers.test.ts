import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Request, Response } from 'express';
import { AppDataSource } from '@config/database';
import { AccessDeniedError, NotFoundError, ServiceOverloadedError } from '@app/errors';
import { Episode } from '@app/models/Episode';
import { CategoryType, Media } from '@app/models/Media';
import { ContentRating, Segment, SegmentStatus, SegmentStorage } from '@app/models/Segment';
import type { User } from '@app/models/User';
import { mediaGrammar, segmentGrammar } from '@app/controllers/mediaGrammarController';
import { mediaSimilar } from '@app/controllers/mediaSimilarityController';
import { personalInsights, referenceInsights } from '@app/controllers/titleInsightsController';
import { forgetTitleFigures } from '@app/services/media/titleInsights';
import { smartSearchSemaphore } from '@app/services/search/segmentDocument/comprehensionFilter';
import { setBossInstance } from '@app/workers/pgBossClient';
import { setupTestSuite } from '../helpers/setup';
import { useRawQueriesAgainstTestDb } from '../helpers/rawQuery';

/** Whether the request looks like it came through our own frontend proxy. */
let fromInternalProxy = true;
vi.mock('@lib/internalProxy', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@lib/internalProxy')>()),
  isInternalProxyRequest: () => fromInternalProxy,
}));

const { grammarCounts, getSimilarMedia } = vi.hoisted(() => ({ grammarCounts: vi.fn(), getSimilarMedia: vi.fn() }));
const { titleInsights, episodeMinutes } = vi.hoisted(() => ({ titleInsights: vi.fn(), episodeMinutes: vi.fn() }));
const { loadTitleCorpus, loadEpisodeTimeline } = vi.hoisted(() => ({
  loadTitleCorpus: vi.fn(),
  loadEpisodeTimeline: vi.fn(),
}));
vi.mock('@app/services/media/grammarCounts', () => ({ grammarCounts }));
vi.mock('@app/services/media/similarity/query', () => ({ getSimilarMedia }));
vi.mock('@app/services/media/titleInsights', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@app/services/media/titleInsights')>()),
  titleInsights,
  episodeMinutes,
  loadTitleCorpus,
  loadEpisodeTimeline,
}));

const { resolveUserSmartSearchAccess, getCachedUserVocabulary } = vi.hoisted(() => ({
  resolveUserSmartSearchAccess: vi.fn(),
  getCachedUserVocabulary: vi.fn(),
}));
vi.mock('@app/services/vocabulary/quota', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@app/services/vocabulary/quota')>()),
  resolveUserSmartSearchAccess,
}));
vi.mock('@app/services/vocabulary/repository', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@app/services/vocabulary/repository')>()),
  getCachedUserVocabulary,
}));

setupTestSuite();
useRawQueriesAgainstTestDb();

const spies: Array<{ mockRestore: () => void }> = [];
let segmentCounter = 0;

beforeAll(() => {
  // Saving a sentence queues index and recurring-line jobs; this file only reads the rows back.
  setBossInstance({
    send: async () => 'test-job-id',
    sendDebounced: async () => 'test-job-id',
    insert: async () => ['test-job-id'],
  } as never);
});

beforeEach(() => {
  fromInternalProxy = true;
  forgetTitleFigures();
  for (const mock of [
    grammarCounts,
    getSimilarMedia,
    titleInsights,
    episodeMinutes,
    loadTitleCorpus,
    loadEpisodeTimeline,
    resolveUserSmartSearchAccess,
    getCachedUserVocabulary,
  ]) {
    mock.mockReset();
  }
  // Each figure call hands the controller's loader back, so the test can see which load it would run.
  titleInsights.mockImplementation(async (mediaId: number, known: ReadonlySet<number>, ignored, load) => ({
    mediaId,
    known: [...known],
    ignored: [...ignored],
    corpus: await load(),
  }));
  episodeMinutes.mockImplementation(async (mediaId: number, episode: number, _known, _ignored, load) => ({
    mediaId,
    episode,
    timeline: await load(),
  }));
  loadTitleCorpus.mockResolvedValue('title corpus');
  loadEpisodeTimeline.mockResolvedValue('episode timeline');
});

afterEach(() => {
  while (spies.length > 0) spies.pop()?.mockRestore();
});

function fakeResponse() {
  const res = { json: vi.fn(), sendStatus: vi.fn(), send: vi.fn(), type: vi.fn() };
  res.type.mockReturnValue(res);
  return res;
}

/** Run a handler with a response nobody reads, for the cases that end in an error. */
function call(handler: (req: Request, res: Response) => Promise<void>, req: Request) {
  return handler(req, fakeResponse() as unknown as Response);
}

function fakeRequest(publicId: string, extra: Partial<Request> = {}): Request {
  return { params: { publicId }, query: {}, ...extra } as unknown as Request;
}

async function saveTitle(slug: string) {
  return Media.create({
    nameJa: `${slug}-ja`,
    nameRomaji: slug,
    nameEn: slug,
    slug,
    airingFormat: 'TV',
    airingStatus: 'FINISHED',
    genres: ['Drama'],
    storage: SegmentStorage.R2,
    startDate: '2024-01-01',
    category: CategoryType.ANIME,
    version: '1.0',
    hashSalt: `salt-${slug}`,
    seasonName: 'WINTER',
    seasonYear: 2024,
    storageBasePath: `media/${slug}`,
  }).save();
}

async function saveEpisodes(mediaId: number, count: number) {
  for (let episodeNumber = 1; episodeNumber <= count; episodeNumber++) {
    await Episode.create({ mediaId, episodeNumber, segmentCount: 0 }).save();
  }
}

async function saveSentence(mediaId: number, episode: number, text: string, status = SegmentStatus.ACTIVE) {
  segmentCounter += 1;
  return Segment.save({
    uuid: `title-panel-${mediaId}-${segmentCounter}`,
    publicId: `tpc${String(segmentCounter).padStart(9, '0')}`,
    position: segmentCounter,
    status,
    startTimeMs: 1000,
    endTimeMs: 2000,
    contentJa: text,
    contentEn: `en-${segmentCounter}`,
    contentEnMt: false,
    contentEs: `es-${segmentCounter}`,
    contentEsMt: false,
    contentRating: ContentRating.SAFE,
    ratingAnalysis: { scores: {}, tags: {} },
    storage: SegmentStorage.R2,
    hashedId: `tpc-hash-${segmentCounter}`,
    storageBasePath: '/test',
    mediaId,
    episode,
  });
}

describe('mediaGrammar', () => {
  it('refuses anything but our own frontend server', async () => {
    fromInternalProxy = false;
    await expect(call(mediaGrammar, fakeRequest('whatever'))).rejects.toBeInstanceOf(AccessDeniedError);
    expect(grammarCounts).not.toHaveBeenCalled();
  });

  it('answers 404 for a title that does not exist', async () => {
    await expect(call(mediaGrammar, fakeRequest('NoSuchTitle1'))).rejects.toBeInstanceOf(NotFoundError);
  });

  it('reports busy rather than partial grammar totals', async () => {
    const title = await saveTitle('grammar-busy');
    grammarCounts.mockResolvedValue(null);

    await expect(call(mediaGrammar, fakeRequest(title.publicId))).rejects.toBeInstanceOf(ServiceOverloadedError);
  });

  it('adds the number of distinct kanji across the active sentences of every episode', async () => {
    const title = await saveTitle('grammar-kanji');
    await saveEpisodes(title.id, 2);
    await saveSentence(title.id, 1, '猫が好き');
    await saveSentence(title.id, 2, '猫と犬');
    await saveSentence(title.id, 2, '鳥', SegmentStatus.DELETED);
    const other = await saveTitle('grammar-other');
    await saveEpisodes(other.id, 1);
    await saveSentence(other.id, 1, '馬');
    grammarCounts.mockResolvedValue({ sentences: 2, counts: [{ slug: 'ga', count: 1 }] });
    const res = fakeResponse();

    await mediaGrammar(fakeRequest(title.publicId), res as unknown as Response);

    expect(grammarCounts).toHaveBeenCalledWith(title.id);
    // 猫, 好 and 犬: the deleted 鳥 and the other title's 馬 do not count, and 猫 counts once.
    expect(res.json).toHaveBeenCalledWith({ sentences: 2, counts: [{ slug: 'ga', count: 1 }], uniqueKanji: 3 });
  });
});

describe('segmentGrammar', () => {
  async function tag(segmentId: number, matches: Array<[slug: string, b: number, e: number]>) {
    for (const [slug, b, e] of matches) {
      await AppDataSource.query(
        'insert into grammar.segment_match (point, segment_id, b, e, len) values ($1, $2, $3, $4, 10)',
        [slug, segmentId, b, e],
      );
    }
  }

  async function savePoint(slug: string, search: boolean) {
    await AppDataSource.query(
      `insert into grammar.point (slug, level, unit, ord, pattern, meaning, lesson, search, rule, rule_hash)
       values ($1, 5, 1, 1, $1, '', false, $2, '[]', 'x') on conflict (slug) do update set search = excluded.search`,
      [slug, search],
    );
  }

  beforeEach(() => {
    spies.push(vi.spyOn(AppDataSource, 'isInitialized', 'get').mockReturnValue(true));
  });

  it('refuses anything but our own frontend server', async () => {
    fromInternalProxy = false;
    await expect(call(segmentGrammar, fakeRequest('whatever'))).rejects.toBeInstanceOf(AccessDeniedError);
  });

  it('answers 404 for a sentence that does not exist or is no longer served', async () => {
    const title = await saveTitle('sentence-grammar-gone');
    await saveEpisodes(title.id, 1);
    const deleted = await saveSentence(title.id, 1, '食べてもいい', SegmentStatus.DELETED);

    await expect(call(segmentGrammar, fakeRequest('NoSuchSegmt1'))).rejects.toBeInstanceOf(NotFoundError);
    await expect(call(segmentGrammar, fakeRequest(deleted.publicId))).rejects.toBeInstanceOf(NotFoundError);
  });

  it('answers only that sentence’s searchable points, where each one starts and ends', async () => {
    const title = await saveTitle('sentence-grammar');
    await saveEpisodes(title.id, 1);
    const asked = await saveSentence(title.id, 1, 'これは食べてもいい');
    const other = await saveSentence(title.id, 1, '食べながら');
    const bare = await saveSentence(title.id, 1, '猫');
    await savePoint('tpc-te-mo-ii', true);
    await savePoint('tpc-wa', true);
    await savePoint('tpc-unsearchable', false);
    await tag(asked.id, [
      ['tpc-te-mo-ii', 5, 9],
      ['tpc-wa', 2, 3],
      ['tpc-unsearchable', 0, 2],
    ]);
    await tag(other.id, [['tpc-wa', 0, 1]]);
    const res = fakeResponse();

    await segmentGrammar(fakeRequest(asked.publicId), res as unknown as Response);
    await segmentGrammar(fakeRequest(bare.publicId), res as unknown as Response);

    expect(res.json.mock.calls).toEqual([
      [
        {
          matches: [
            { slug: 'tpc-wa', b: 2, e: 3 },
            { slug: 'tpc-te-mo-ii', b: 5, e: 9 },
          ],
        },
      ],
      [{ matches: [] }],
    ]);
  });
});

describe('mediaSimilar', () => {
  it('refuses anything but our own frontend server', async () => {
    fromInternalProxy = false;
    await expect(call(mediaSimilar, fakeRequest('whatever'))).rejects.toBeInstanceOf(AccessDeniedError);
  });

  it('answers 404 for a title that does not exist', async () => {
    await expect(call(mediaSimilar, fakeRequest('NoSuchTitle1'))).rejects.toBeInstanceOf(NotFoundError);
    expect(getSimilarMedia).not.toHaveBeenCalled();
  });

  it('returns eight similar titles for the one asked about', async () => {
    const title = await saveTitle('similar-seed');
    getSimilarMedia.mockResolvedValue([{ publicId: 'Neighbour001' }]);
    const res = fakeResponse();

    await mediaSimilar(fakeRequest(title.publicId), res as unknown as Response);

    expect(getSimilarMedia).toHaveBeenCalledWith(AppDataSource, title.id, 8);
    expect(res.json).toHaveBeenCalledWith({ items: [{ publicId: 'Neighbour001' }] });
  });
});

describe('referenceInsights', () => {
  it('refuses anything but our own frontend server', async () => {
    fromInternalProxy = false;
    await expect(call(referenceInsights, fakeRequest('whatever'))).rejects.toBeInstanceOf(AccessDeniedError);
  });

  it('answers 404 for a title that does not exist', async () => {
    await expect(call(referenceInsights, fakeRequest('NoSuchTitle1'))).rejects.toBeInstanceOf(NotFoundError);
  });

  it('scores the whole title against the 1000 most frequent words', async () => {
    const title = await saveTitle('reference-title');
    const res = fakeResponse();

    await referenceInsights(fakeRequest(title.publicId), res as unknown as Response);

    expect(titleInsights).toHaveBeenCalledWith(title.id, expect.any(Set), new Set(), expect.any(Function));
    expect(loadTitleCorpus).toHaveBeenCalledWith(title.id);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ mediaId: title.id, corpus: 'title corpus' }));
  });

  it('scores one episode when an episode number is given', async () => {
    const title = await saveTitle('reference-episode');
    const res = fakeResponse();

    await referenceInsights(fakeRequest(title.publicId, { query: { episode: '3' } }), res as unknown as Response);

    expect(loadEpisodeTimeline).toHaveBeenCalledWith(title.id, 3);
    expect(res.json).toHaveBeenCalledWith({ mediaId: title.id, episode: 3, timeline: 'episode timeline' });
    expect(titleInsights).not.toHaveBeenCalled();
  });

  it.each([['abc'], ['-1'], ['12345678'], [['1', '2']]])('answers 400 for the episode %j', async (episode) => {
    const title = await saveTitle(`reference-bad-${String(episode).replace(/\W/g, '')}`);
    const res = fakeResponse();

    await referenceInsights(fakeRequest(title.publicId, { query: { episode } as never }), res as unknown as Response);

    expect(res.sendStatus).toHaveBeenCalledWith(400);
    expect(res.json).not.toHaveBeenCalled();
    expect(episodeMinutes).not.toHaveBeenCalled();
  });

  it('reports busy when every search slot stays taken', async () => {
    const title = await saveTitle('reference-busy');
    spies.push(vi.spyOn(smartSearchSemaphore, 'run').mockResolvedValue({ busy: true } as never));

    await expect(call(referenceInsights, fakeRequest(title.publicId))).rejects.toBeInstanceOf(ServiceOverloadedError);
    expect(loadTitleCorpus).not.toHaveBeenCalled();
  });
});

describe('personalInsights', () => {
  const reader = { id: 4242, vocabularyRevision: 7 } as User;

  it('refuses a request without a signed-in reader', async () => {
    await expect(call(personalInsights, fakeRequest('whatever'))).rejects.toBeInstanceOf(AccessDeniedError);
    expect(resolveUserSmartSearchAccess).not.toHaveBeenCalled();
  });

  it('refuses a reader whose plan does not include title comprehension', async () => {
    resolveUserSmartSearchAccess.mockResolvedValue({ unlimited: false });

    const req = fakeRequest('whatever', { user: reader });
    await expect(call(personalInsights, req)).rejects.toBeInstanceOf(AccessDeniedError);
    expect(getCachedUserVocabulary).not.toHaveBeenCalled();
  });

  it('scores the title against the reader’s own known and ignored words', async () => {
    const title = await saveTitle('personal-title');
    resolveUserSmartSearchAccess.mockResolvedValue({ unlimited: true });
    getCachedUserVocabulary.mockResolvedValue({ revision: 7, knownSet: new Set([11, 12]), ignoredSet: new Set([13]) });
    const res = fakeResponse();

    await personalInsights(fakeRequest(title.publicId, { user: reader }), res as unknown as Response);

    expect(getCachedUserVocabulary).toHaveBeenCalledWith(AppDataSource, 4242, 7);
    const figures = { mediaId: title.id, known: [11, 12], ignored: [13], corpus: 'title corpus' };
    expect(res.type).toHaveBeenCalledWith('application/json');
    expect(res.send).toHaveBeenCalledWith(JSON.stringify(figures));
  });

  it('keeps a reader’s answer until their vocabulary changes, and counts only that reader again', async () => {
    const title = await saveTitle('personal-revision');
    resolveUserSmartSearchAccess.mockResolvedValue({ unlimited: true });
    getCachedUserVocabulary.mockResolvedValue({ revision: 7, knownSet: new Set([11]), ignoredSet: new Set() });
    const other = { id: 5151, vocabularyRevision: 2 } as User;
    const ask = async (user: User) => {
      const res = fakeResponse();
      await personalInsights(fakeRequest(title.publicId, { user }), res as unknown as Response);
      return JSON.parse(res.send.mock.calls[0]?.[0] as string) as { known: number[] };
    };

    await ask(reader);
    await ask(reader);
    expect(titleInsights).toHaveBeenCalledTimes(1);

    // Saving a word bumps the revision: the next visit misses and is counted with the new known words.
    getCachedUserVocabulary.mockResolvedValue({ revision: 8, knownSet: new Set([11, 14]), ignoredSet: new Set() });
    expect((await ask({ ...reader, vocabularyRevision: 8 } as User)).known).toEqual([11, 14]);
    expect(titleInsights).toHaveBeenCalledTimes(2);

    // Another reader never gets the first reader's answer.
    getCachedUserVocabulary.mockResolvedValue({ revision: 2, knownSet: new Set([99]), ignoredSet: new Set() });
    expect((await ask(other)).known).toEqual([99]);
    expect(titleInsights).toHaveBeenCalledTimes(3);
  });

  it('answers 400 for an episode that is not a number', async () => {
    const title = await saveTitle('personal-bad-episode');
    resolveUserSmartSearchAccess.mockResolvedValue({ unlimited: true });
    const res = fakeResponse();

    const req = fakeRequest(title.publicId, { user: reader, query: { episode: 'two' } });
    await personalInsights(req, res as unknown as Response);

    expect(res.sendStatus).toHaveBeenCalledWith(400);
    expect(getCachedUserVocabulary).not.toHaveBeenCalled();
  });

  it('reads the first vocabulary revision for a reader who has never saved a word', async () => {
    const title = await saveTitle('personal-new-reader');
    resolveUserSmartSearchAccess.mockResolvedValue({ unlimited: true });
    getCachedUserVocabulary.mockResolvedValue({ revision: 0, knownSet: new Set(), ignoredSet: new Set() });

    const req = fakeRequest(title.publicId, { user: { id: 4243 } as User });
    await personalInsights(req, fakeResponse() as unknown as Response);

    expect(getCachedUserVocabulary).toHaveBeenCalledWith(AppDataSource, 4243, 0);
  });
});
