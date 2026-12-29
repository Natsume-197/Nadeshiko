import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { Job, PgBoss } from 'pg-boss';
import { setupTestSuite } from '../helpers/setup';
import { loadFixtures, type LoadedFixtures } from '../fixtures/loader';
import { Segment, SegmentStatus, type SlimToken } from '@app/models/Segment';
import { setBossInstance } from '@app/workers/pgBossClient';
import { registerTokenParseWorker } from '@app/workers/tokenParseWorker';
import { MEDIA_NAMES_QUEUE, TOKEN_PARSE_QUEUE, TOKEN_SWEEP_QUEUE } from '@app/workers/queueNames';
import { setNameByHand } from '@app/services/mediaNames/store';
import { NADESHIKO_PARSER_REVISION, parseWithNadeshiko } from '@app/services/parser/nadeshiko';

vi.mock('@app/services/parser/nadeshiko', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@app/services/parser/nadeshiko')>();
  return {
    ...actual,
    parseWithNadeshiko: vi.fn(),
  };
});

setupTestSuite();

const parseWithNadeshikoMock = vi.mocked(parseWithNadeshiko);

let fixtures: LoadedFixtures;
let insert: ReturnType<typeof vi.fn>;
let sendDebounced: ReturnType<typeof vi.fn>;
let handlers: Record<string, (jobs: Job<any>[]) => Promise<void>>;

function tokensFor(surface: string): SlimToken[] {
  return [{ s: surface, d: surface, r: surface, b: 0, e: surface.length, p: '名詞' }];
}

/** Register through `registerTokenParseWorker` so queue names, pull size, and instrumentation are tested; calling
 * handlers directly would miss a wrong queue wiring. */
async function captureHandlers(): Promise<void> {
  handlers = {};
  const work = vi.fn(async (queue: string, ...rest: unknown[]) => {
    handlers[queue] = rest[rest.length - 1] as (jobs: Job<any>[]) => Promise<void>;
    return queue;
  });

  await registerTokenParseWorker({ work } as unknown as PgBoss);
}

async function buildSegment(overrides: Partial<Segment> = {}): Promise<Segment> {
  const media = fixtures.media.testShow;
  const episode = fixtures.episodes.pilot;

  return Object.assign(new Segment(), {
    uuid: `test-${Date.now()}-${Math.random()}`,
    position: 1,
    status: SegmentStatus.ACTIVE,
    startTimeMs: 0,
    endTimeMs: 5000,
    contentJa: 'テスト',
    contentEs: 'Prueba',
    contentEn: 'Test',
    contentEsMt: false,
    contentEnMt: false,
    contentRating: 'SAFE',
    ratingAnalysis: { scores: {}, tags: {} },
    storage: 'R2',
    hashedId: `hashed-${Date.now()}-${Math.random()}`,
    mediaId: media.id,
    episode: episode.episodeNumber,
    storageBasePath: '/test',
    tokens: null,
    ...overrides,
  }).save();
}

beforeEach(async () => {
  fixtures = await loadFixtures(['mediaWithEpisode']);
  insert = vi.fn().mockResolvedValue(['job-id']);
  sendDebounced = vi.fn().mockResolvedValue('job-id');
  setBossInstance({ insert, sendDebounced } as any);
  parseWithNadeshikoMock.mockReset();
  await captureHandlers();
});

describe('token parse worker', () => {
  it('writes the analysis returned by the parser and asks for a reindex', async () => {
    const segment = await buildSegment({ contentJa: '走る' });
    parseWithNadeshikoMock.mockResolvedValue([tokensFor('走る')]);

    await handlers[TOKEN_PARSE_QUEUE]([{ data: { segmentId: segment.id } } as Job<any>]);

    expect(parseWithNadeshikoMock).toHaveBeenCalledWith(expect.anything(), ['走る']);

    const reloaded = await Segment.findOneByOrFail({ id: segment.id });
    expect(reloaded.tokens).toEqual(tokensFor('走る'));
    expect(reloaded.parserVersion).toBe(`nadeshiko-${NADESHIKO_PARSER_REVISION}`);

    // The UPDATE is a raw statement, so no subscriber fires — the worker owning
    // the reindex is what keeps this path from needing a second command.
    expect(insert).toHaveBeenCalledWith('es-sync-update', [{ data: { segmentId: segment.id, operation: 'UPDATE' } }]);
  });

  it('reads the names of the sentence’s title its own way, and asks for the title to be looked at again', async () => {
    const segment = await buildSegment({ contentJa: '月', contentEn: 'Light', contentEs: 'Light' });
    await setNameByHand(Segment.getRepository(), segment.mediaId, '月', 'らいと');
    parseWithNadeshikoMock.mockResolvedValue([tokensFor('月')]);

    await handlers[TOKEN_PARSE_QUEUE]([{ data: { segmentId: segment.id } } as Job<any>]);

    const reloaded = await Segment.findOneByOrFail({ id: segment.id });
    expect(reloaded.tokens).toMatchObject([{ s: '月', r: 'ライト', raw: tokensFor('月') }]);
    expect(sendDebounced).toHaveBeenCalledWith(
      MEDIA_NAMES_QUEUE,
      { mediaId: segment.mediaId },
      null,
      expect.any(Number),
      `${segment.mediaId}`,
    );
  });

  it('refuses to write an analysis of a sentence that has since been edited', async () => {
    const segment = await buildSegment({ contentJa: '走る' });

    // Do not write stale offsets after the parser responds; the row may have changed while parsing.
    parseWithNadeshikoMock.mockImplementation(async () => {
      await Segment.update({ id: segment.id }, { contentJa: '歩く' });
      return [tokensFor('走る')];
    });

    await handlers[TOKEN_PARSE_QUEUE]([{ data: { segmentId: segment.id } } as Job<any>]);

    const reloaded = await Segment.findOneByOrFail({ id: segment.id });
    expect(reloaded.contentJa).toBe('歩く');
    expect(reloaded.tokens).toBeNull();
    expect(insert).not.toHaveBeenCalled();
  });

  it('parses a whole pull in one parser call and skips ids that no longer exist', async () => {
    const first = await buildSegment({ contentJa: '朝', position: 1 });
    const second = await buildSegment({ contentJa: '夜', position: 2 });
    parseWithNadeshikoMock.mockResolvedValue([tokensFor('朝'), tokensFor('夜')]);

    await handlers[TOKEN_PARSE_QUEUE]([
      { data: { segmentId: first.id } },
      { data: { segmentId: second.id } },
      { data: { segmentId: 999_999_999 } },
    ] as Job<any>[]);

    expect(parseWithNadeshikoMock).toHaveBeenCalledTimes(1);
    expect(parseWithNadeshikoMock).toHaveBeenCalledWith(expect.anything(), ['朝', '夜']);

    expect((await Segment.findOneByOrFail({ id: first.id })).tokens).toEqual(tokensFor('朝'));
    expect((await Segment.findOneByOrFail({ id: second.id })).tokens).toEqual(tokensFor('夜'));
  });

  it('does not call the parser when every id in the pull is gone', async () => {
    await handlers[TOKEN_PARSE_QUEUE]([{ data: { segmentId: 999_999_999 } } as Job<any>]);

    expect(parseWithNadeshikoMock).not.toHaveBeenCalled();
    expect(insert).not.toHaveBeenCalled();
  });

  it('sweeps untokenized segments and leaves the tokenized and the deleted alone', async () => {
    const untokenized = await buildSegment({ contentJa: '未', position: 1 });
    const alreadyParsed = await buildSegment({ contentJa: '済', position: 2, tokens: tokensFor('済') });
    const deleted = await buildSegment({ contentJa: '消', position: 3, status: SegmentStatus.DELETED });

    await handlers[TOKEN_SWEEP_QUEUE]([]);

    const enqueued: number[] = insert.mock.calls
      .filter(([queue]) => queue === TOKEN_PARSE_QUEUE)
      .flatMap(([, jobs]) => jobs.map((job: { data: { segmentId: number } }) => job.data.segmentId));

    expect(enqueued).toContain(untokenized.id);
    expect(enqueued).not.toContain(alreadyParsed.id);
    // Not served and not indexed, so parsing it spends parser CPU on text no
    // reader can reach.
    expect(enqueued).not.toContain(deleted.id);
  });

  it('enqueues nothing when the corpus is fully parsed', async () => {
    await buildSegment({ contentJa: '済', tokens: tokensFor('済') });

    await handlers[TOKEN_SWEEP_QUEUE]([]);

    expect(insert).not.toHaveBeenCalled();
  });
});
