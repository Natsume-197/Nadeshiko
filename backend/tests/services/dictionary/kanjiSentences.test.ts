import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Request, Response } from 'express';
import { AccessDeniedError } from '@app/errors';
import { kanjiPageSentences } from '@app/controllers/kanjiSentencesController';
import { In, Like } from 'typeorm';
import request from '../../helpers/http';
import { CategoryType, Media, Segment } from '@app/models';
import { ContentRating } from '@app/models/Segment';
import { MEDIA_INFO_CACHE } from '@app/models/Media';
import { SegmentDocument } from '@app/services/search/SegmentDocument';
import { SegmentIndexer } from '@app/services/search/segmentDocument/SegmentIndexer';
import {
  buildKanjiSentences,
  kanjiToRefresh,
  readKanjiSentences,
  refreshAllKanjiSentences,
  servedKanjiSentences,
} from '@app/services/dictionary/kanjiSentences';
import * as esSyncQueue from '@app/workers/esSyncQueue';
import { client, INDEX_NAME } from '@config/elasticsearch';
import { Cache } from '@lib/cache';
import { isEsAvailable, seedSegmentsIntoEs } from '../../helpers/esFixtures';
import { createTestApp, setupTestSuite, TestDataSource, type TestServer } from '../../helpers/setup';

// A kanji no other fixture uses, so the corpus seen here is only this file's sentences.
const KANJI = '黴';
const SLUG_PREFIX = `kanji-sentences-${Date.now()}`;

const esAvailable = await isEsAvailable();

setupTestSuite();

describe.skipIf(!esAvailable)('kanji page sentences (real HTTP/Postgres/Elasticsearch)', () => {
  let server: TestServer;
  let sendEsSyncJob: ReturnType<typeof vi.spyOn>;
  const segmentIds = new Set<number>();

  beforeAll(async () => {
    sendEsSyncJob = vi.spyOn(esSyncQueue, 'sendEsSyncJob').mockResolvedValue(null);
    server = createTestApp();
  });

  afterAll(() => {
    sendEsSyncJob?.mockRestore();
  });

  async function seed() {
    const titles = [
      { name: 'a', category: CategoryType.ANIME, lines: [`${KANJI}が生えた`, `${KANJI}菌の話`, '関係ない文'] },
      { name: 'b', category: CategoryType.JDRAMA, lines: [`パンに${KANJI}`] },
    ];
    for (const title of titles) {
      const seeded = await seedSegmentsIntoEs(
        { slug: `${SLUG_PREFIX}-${title.name}`, category: title.category },
        title.lines.map((line, position) => ({ contentJa: line, position: position + 1 })),
      );
      for (const segment of seeded.segments) segmentIds.add(segment.id);
    }
    // An explicit sentence with the kanji: never on the public page.
    const explicit = await seedSegmentsIntoEs({ slug: `${SLUG_PREFIX}-explicit` }, [
      { contentJa: `${KANJI}だらけ`, position: 1, contentRating: ContentRating.EXPLICIT },
    ]);
    for (const segment of explicit.segments) segmentIds.add(segment.id);
  }

  afterEach(async () => {
    const media = await Media.find({ select: { id: true }, where: { slug: Like(`${SLUG_PREFIX}-%`) } });
    if (media.length > 0) {
      const rows = await Segment.find({ select: { id: true }, where: { mediaId: In(media.map((m) => m.id)) } });
      for (const row of rows) segmentIds.add(row.id);
    }
    for (const id of segmentIds) await SegmentIndexer.delete(id);
    segmentIds.clear();
    await client.indices.refresh({ index: INDEX_NAME });
    Cache.invalidate(MEDIA_INFO_CACHE);
    Cache.invalidate(SegmentDocument.SEARCH_STATS_CACHE);
  });

  it('stores exactly what the site’s own search and stats requests answer', async () => {
    await seed();
    const query = { search: KANJI, matchMode: 'CONTAINS' };
    const filters = { contentRating: ['SAFE', 'SUGGESTIVE'] };

    const search = await request(server)
      .post('/v1/search')
      .send({ query, take: 8, filters, include: ['media'] });
    const stats = await request(server).post('/v1/search/stats').send({ query, filters });
    expect(search.status).toBe(200);
    expect(stats.status).toBe(200);
    expect(search.body.segments).toHaveLength(3);

    const { totals, ...sentences } = await buildKanjiSentences(KANJI);

    expect(JSON.parse(JSON.stringify(sentences))).toEqual(search.body);
    const sentenceCount = stats.body.categories.reduce((sum: number, c: { count: number }) => sum + c.count, 0);
    expect(totals).toEqual({ sentences: sentenceCount, titles: stats.body.media.length });
    expect(totals).toEqual({ sentences: 3, titles: 2 });
  });

  it('builds a kanji once on its first visit, then reads the stored row', async () => {
    await seed();
    await TestDataSource.query(
      `INSERT INTO dict.kanji (character, stroke_count, grade, meanings_en) VALUES ($1, 23, NULL, '{mold}')`,
      [KANJI],
    );
    const searchSpy = vi.spyOn(SegmentDocument, 'search');

    const first = await servedKanjiSentences(TestDataSource, KANJI);
    const second = await servedKanjiSentences(TestDataSource, KANJI);

    expect(first?.totals).toEqual({ sentences: 3, titles: 2 });
    expect(JSON.parse(JSON.stringify(second))).toEqual(JSON.parse(JSON.stringify(first)));
    expect(searchSpy).toHaveBeenCalledTimes(1);
    expect(await readKanjiSentences(TestDataSource, KANJI)).not.toBeNull();
    // A kanji opened once is kept up to date by the nightly pass.
    expect(await kanjiToRefresh(TestDataSource)).toContain(KANJI);
    searchSpy.mockRestore();
  });

  it('stores nothing for a character that is not in the kanji dictionary', async () => {
    expect(await servedKanjiSentences(TestDataSource, 'ア')).toBeNull();
    expect(await readKanjiSentences(TestDataSource, 'ア')).toBeNull();
  });

  it('rebuilds every stored kanji in the nightly pass', async () => {
    await TestDataSource.query(
      `INSERT INTO "KanjiStoredSentences" (character, data, computed_at) VALUES ($1, '{"stale":true}', now() - interval '2 days')`,
      [KANJI],
    );
    await seed();

    const result = await refreshAllKanjiSentences(TestDataSource, { pauseMs: 0 });

    expect(result.failed).toBe(0);
    expect((await readKanjiSentences(TestDataSource, KANJI))?.totals).toEqual({ sentences: 3, titles: 2 });
  });
});

describe('the kanji page sentences route', () => {
  it('refuses a request that did not come through the frontend server', async () => {
    const req = { params: { character: KANJI }, headers: {}, get: () => undefined } as unknown as Request;
    const res = { json: vi.fn() } as unknown as Response;
    await expect(kanjiPageSentences(req, res)).rejects.toBeInstanceOf(AccessDeniedError);
  });
});
