import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Request, Response } from 'express';
import { Media, Tier } from '@app/models';
import { SegmentDocument } from '@app/services/search/SegmentDocument';
import * as comprehensionFilter from '@app/services/search/segmentDocument/comprehensionFilter';
import * as wordAttributionLookup from '@app/services/search/segmentDocument/wordAttributionLookup';
import * as repoSvc from '@app/services/vocabulary/repository';
import * as searchFilters from '@app/controllers/searchFilters';
import * as searchMapper from '@app/controllers/mappers/searchMapper';
import {
  getComprehensionCounts,
  getMediaComprehension,
  searchWithComprehension,
} from '@app/controllers/smartSearchController';

function makeRes() {
  const state = { statusCode: 200, body: undefined as unknown };
  const res = {
    status: vi.fn().mockImplementation((code: number) => {
      state.statusCode = code;
      return res;
    }),
    json: vi.fn().mockImplementation((body: unknown) => {
      state.body = body;
      return res;
    }),
  };
  return { state, res: res as unknown as Response };
}

function makeReq(overrides: Partial<Request> = {}): Request {
  return {
    user: { id: 9, tierId: 'tier-free', role: 'USER', vocabularyRevision: 1, smartSearchTrialEndsAt: null },
    body: {},
    ...overrides,
  } as unknown as Request;
}

const vocabStub = {
  userId: 9,
  revision: 1,
  knownIds: [10],
  ignoredIds: [],
  knownSet: new Set([10]),
  ignoredSet: new Set<number>(),
  packedKnown: { bits: '', minId: 0, maxId: -1, overflow: [10] },
  packedIgnored: { bits: '', minId: 0, maxId: -1, overflow: [] },
};

describe('smartSearchController', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('handles searchWithComprehension auth, validation, upgrade gate, quota, cache, and annotation', async () => {
    const unauth = makeRes();
    await searchWithComprehension(makeReq({ user: undefined }), unauth.res);
    expect(unauth.state.statusCode).toBe(401);

    vi.spyOn(comprehensionFilter, 'isSmartSearchEnabled').mockReturnValueOnce(false);
    const disabled = makeRes();
    await searchWithComprehension(makeReq({ body: { comprehension: { level: 1 } } }), disabled.res);
    expect(disabled.state.statusCode).toBe(503);

    vi.spyOn(comprehensionFilter, 'isSmartSearchEnabled').mockReturnValue(true);
    const badLevel = makeRes();
    await searchWithComprehension(makeReq({ body: { comprehension: { level: 9 } } }), badLevel.res);
    expect(badLevel.state.statusCode).toBe(400);

    vi.spyOn(Tier, 'findOne').mockResolvedValue({ id: 'tier-free', features: [] } as unknown as Tier);
    vi.spyOn(repoSvc, 'getCachedUserVocabulary').mockResolvedValue(vocabStub);
    vi.spyOn(wordAttributionLookup, 'attributeTokensOnDemand').mockResolvedValue(new Map());

    // Free user requesting any i+N filter gets 403 upgrade required (7-day trial or Seed)
    const upgradeI1 = makeRes();
    await searchWithComprehension(makeReq({ body: { comprehension: { level: 1 } } }), upgradeI1.res);
    expect(upgradeI1.state.statusCode).toBe(403);

    const upgradeI2 = makeRes();
    await searchWithComprehension(makeReq({ body: { comprehension: { level: 2 } } }), upgradeI2.res);
    expect(upgradeI2.state.statusCode).toBe(403);

    // Free user running regular search (no comprehension filter) gets 200 with badges
    vi.spyOn(searchFilters, 'resolveMediaFilterIds').mockResolvedValue({});
    vi.spyOn(searchFilters, 'resolvePreferredMediaIds').mockResolvedValue(new Set());
    vi.spyOn(SegmentDocument, 'search').mockResolvedValueOnce({
      segments: [{ id: 1 }],
      total: 1,
    } as never);
    vi.spyOn(searchMapper, 'toSearchResponseDTO').mockReturnValueOnce({
      segments: [{ publicId: 's1', textJa: { content: '猫', tokens: [] } }],
      media: {},
      pagination: { total: 1, estimatedTotalHits: 1, hasMore: false },
    } as never);

    const regularFree = makeRes();
    await searchWithComprehension(makeReq({ body: { query: { search: '猫' } } }), regularFree.res);
    expect(regularFree.state.statusCode).toBe(200);

    // Trial / Seed user requesting i+1 succeeds and caches response
    const futureTrial = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    const trialUserReq = (body: Record<string, unknown>) =>
      makeReq({
        user: {
          id: 9,
          tierId: 'tier-free',
          role: 'USER',
          vocabularyRevision: 1,
          smartSearchTrialEndsAt: futureTrial,
        } as unknown as Request['user'],
        body,
      });

    vi.spyOn(SegmentDocument, 'searchWithFilters').mockResolvedValueOnce({
      segments: [{ id: 1 }],
      total: 1,
    } as never);
    vi.spyOn(searchMapper, 'toSearchResponseDTO').mockReturnValueOnce({
      segments: [{ publicId: 's1', textJa: { content: '猫', tokens: [] } }],
      media: {},
      pagination: { total: 1, estimatedTotalHits: 1, hasMore: false },
    } as never);

    const ok = makeRes();
    await searchWithComprehension(
      trialUserReq({ query: { search: '猫' }, comprehension: { level: 1, mode: 'exact' } }),
      ok.res,
    );
    expect(ok.state.statusCode).toBe(200);

    // Second identical call hits in-memory response cache
    const cached = makeRes();
    await searchWithComprehension(
      trialUserReq({ query: { search: '猫' }, comprehension: { level: 1, mode: 'exact' } }),
      cached.res,
    );
    expect(cached.state.statusCode).toBe(200);
  });

  it('handles getComprehensionCounts and getMediaComprehension including caching', async () => {
    const unauth = makeRes();
    await getComprehensionCounts(makeReq({ user: undefined }), unauth.res);
    expect(unauth.state.statusCode).toBe(401);

    vi.spyOn(comprehensionFilter, 'isSmartSearchEnabled').mockReturnValue(true);
    vi.spyOn(repoSvc, 'getCachedUserVocabulary').mockResolvedValue(vocabStub);
    vi.spyOn(searchFilters, 'resolveMediaFilterIds').mockResolvedValue({});
    const countsSpy = vi
      .spyOn(SegmentDocument, 'comprehensionCounts')
      .mockResolvedValueOnce({ 0: 4, 1: 8, 2: 2, 3: 1 });

    const countsRes = makeRes();
    await getComprehensionCounts(makeReq({ body: { query: { search: '犬' } } }), countsRes.res);
    expect(countsRes.state.statusCode).toBe(200);
    expect(countsRes.state.body).toEqual({ counts: { 0: 4, 1: 8, 2: 2, 3: 1 }, cappedAt: 1000, revision: 1 });

    // Cached second call
    const countsCached = makeRes();
    await getComprehensionCounts(makeReq({ body: { query: { search: '犬' } } }), countsCached.res);
    expect(countsSpy).toHaveBeenCalledTimes(1);

    // getMediaComprehension empty input
    const emptyMedia = makeRes();
    await getMediaComprehension(makeReq({ body: { mediaPublicIds: [] } }), emptyMedia.res);
    expect(emptyMedia.state.body).toEqual({ media: {}, revision: 1 });

    // getMediaComprehension fetches missing then caches
    const qb = {
      select: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      getMany: vi.fn().mockResolvedValue([{ id: 50, publicId: 'media-abc' }]),
    };
    vi.spyOn(Media, 'createQueryBuilder').mockReturnValueOnce(qb as never);
    const statsSpy = vi
      .spyOn(SegmentDocument, 'mediaComprehensionStats')
      .mockResolvedValueOnce(
        new Map([
          [
            50,
            {
              knownWordPct: 85,
              uniqueWordPct: 62.5,
              knownSentencePct: 70,
              i1SentencePct: 20,
              i2SentencePct: 5,
              i0Count: 70,
              i1Count: 20,
              i2Count: 5,
              totalRated: 100,
              wordCount: 400,
              uniqueWordCount: 160,
              uniqueKnownCount: 100,
              characterCount: 1500,
              avgSentenceLength: 15,
              avgDifficulty: 1800,
            },
          ],
        ]),
      );

    const mediaRes = makeRes();
    await getMediaComprehension(makeReq({ body: { mediaPublicIds: ['media-abc'] } }), mediaRes.res);
    expect(mediaRes.state.statusCode).toBe(200);
    expect((mediaRes.state.body as { media: Record<string, { i1Count: number }> }).media['media-abc']?.i1Count).toBe(
      20,
    );

    // Second call hits cache
    const mediaCached = makeRes();
    await getMediaComprehension(makeReq({ body: { mediaPublicIds: ['media-abc'] } }), mediaCached.res);
    expect(statsSpy).toHaveBeenCalledTimes(1);
  });
});
