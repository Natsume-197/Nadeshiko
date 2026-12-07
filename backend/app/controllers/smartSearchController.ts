import type { Request, Response } from 'express';
import { AppDataSource } from '@config/database';
import { Media, Tier } from '@app/models';
import { SegmentDocument } from '@app/services/search/SegmentDocument';
import {
  buildComprehensionFilterClause,
  isSmartSearchEnabled,
  smartSearchSemaphore,
  type ComprehensionLevel,
  type ComprehensionMode,
} from '@app/services/search/segmentDocument/comprehensionFilter';
import {
  computeComprehension,
  isCountableToken,
  tokenAttributionCacheKey,
  type AttributableToken,
} from '@app/services/search/segmentDocument/wordAttribution';
import { attributeTokensOnDemand } from '@app/services/search/segmentDocument/wordAttributionLookup';
import { getCachedUserVocabulary } from '@app/services/vocabulary/repository';
import {
  buildSmartSearchHash,
  checkSmartSearchQuota,
  consumeSmartSearchQuota,
  isComprehensionLevelAllowed,
  resolveSmartSearchAccess,
} from '@app/services/vocabulary/quota';
import { toSearchResponseDTO } from './mappers/searchMapper';
import {
  clampSegmentStatus,
  isGrammarAccessLimited,
  resolveGrammarFilterSlugs,
  resolveMediaFilterIds,
  resolvePreferredMediaIds,
} from './searchFilters';

/** Short-lived in-process cache of `Tier.features` (3–4 rows total) so search avoids a Postgres hit per request. */
const TIER_CACHE_TTL_MS = 5 * 60 * 1000;
const tierFeaturesCache = new Map<string, { features: string[] | null; expiresAt: number }>();

async function getCachedTierFeatures(tierId: string | null | undefined): Promise<string[] | null> {
  if (!tierId) return null;
  const now = Date.now();
  const hit = tierFeaturesCache.get(tierId);
  if (hit && hit.expiresAt > now) return hit.features;
  const tier = await Tier.findOne({ where: { id: tierId } });
  const features = tier?.features ?? null;
  tierFeaturesCache.set(tierId, { features, expiresAt: now + TIER_CACHE_TTL_MS });
  return features;
}

/** Per-user LRU cache for `/v1/search/comprehension/counts` (never shared across users, invalidated by revision). */
const COUNTS_CACHE_MAX = 500;
const COUNTS_CACHE_TTL_MS = 60 * 1000;
const comprehensionCountsCache = new Map<
  string,
  { counts: { 0: number; 1: number; 2: number; 3: number }; expiresAt: number }
>();

function getCachedCounts(key: string): { 0: number; 1: number; 2: number; 3: number } | null {
  const hit = comprehensionCountsCache.get(key);
  if (!hit) return null;
  if (hit.expiresAt <= Date.now()) {
    comprehensionCountsCache.delete(key);
    return null;
  }
  comprehensionCountsCache.delete(key);
  comprehensionCountsCache.set(key, hit);
  return hit.counts;
}

function setCachedCounts(key: string, counts: { 0: number; 1: number; 2: number; 3: number }): void {
  comprehensionCountsCache.delete(key);
  comprehensionCountsCache.set(key, { counts, expiresAt: Date.now() + COUNTS_CACHE_TTL_MS });
  if (comprehensionCountsCache.size > COUNTS_CACHE_MAX) {
    const oldest = comprehensionCountsCache.keys().next().value;
    if (oldest !== undefined) comprehensionCountsCache.delete(oldest);
  }
}

/**
 * Short-lived per-user LRU response cache for switching between `Off / i+0 / i+1 / i+2 / i+3` tabs.
 * Keyed strictly by `userId:revision:...` (never shared across users, invalidated immediately on any vocab edit).
 */
const SEARCH_CACHE_MAX = 150;
const SEARCH_CACHE_TTL_MS = 30 * 1000;
const smartSearchResponseCache = new Map<string, { payload: unknown; expiresAt: number }>();

function getCachedSearchPayload(key: string): unknown | null {
  const hit = smartSearchResponseCache.get(key);
  if (!hit) return null;
  if (hit.expiresAt <= Date.now()) {
    smartSearchResponseCache.delete(key);
    return null;
  }
  smartSearchResponseCache.delete(key);
  smartSearchResponseCache.set(key, hit);
  return hit.payload;
}

function setCachedSearchPayload(key: string, payload: unknown): void {
  smartSearchResponseCache.delete(key);
  smartSearchResponseCache.set(key, { payload, expiresAt: Date.now() + SEARCH_CACHE_TTL_MS });
  if (smartSearchResponseCache.size > SEARCH_CACHE_MAX) {
    const oldest = smartSearchResponseCache.keys().next().value;
    if (oldest !== undefined) smartSearchResponseCache.delete(oldest);
  }
}

/**
 * Internal site-only Smart Search endpoint (`POST /v1/search/comprehension`).
 * Protected by `requireSessionAuth` + `noCache` — never exposed in the public API or SDKs.
 */
export async function searchWithComprehension(req: Request, res: Response): Promise<void> {
  const user = req.user;
  if (!user) {
    res.status(401).json({ code: 'UNAUTHORIZED', detail: 'Sign in required.' });
    return;
  }

  const body = req.body ?? {};
  const compReq = body.comprehension as { level?: number; mode?: ComprehensionMode } | undefined;
  const hasFilter = compReq !== undefined && compReq.level !== undefined;

  if (hasFilter && !isSmartSearchEnabled()) {
    res.status(503).json({ code: 'SMART_SEARCH_DISABLED', detail: 'Smart Search is currently disabled.' });
    return;
  }

  const level = hasFilter ? (Number(compReq.level) as ComprehensionLevel) : undefined;
  const mode: ComprehensionMode = compReq?.mode === 'at_most' ? 'at_most' : 'exact';
  if (hasFilter && level !== 0 && level !== 1 && level !== 2 && level !== 3) {
    res.status(400).json({ code: 'INVALID_REQUEST', detail: 'comprehension.level must be 0, 1, 2, or 3.' });
    return;
  }

  const [tierFeatures, vocab] = await Promise.all([
    getCachedTierFeatures(user.tierId),
    getCachedUserVocabulary(AppDataSource, user.id, user.vocabularyRevision ?? 0),
  ]);

  const access = resolveSmartSearchAccess(user, tierFeatures);
  let quotaInfo: Awaited<ReturnType<typeof consumeSmartSearchQuota>> | null = null;
  let pendingSearchHash: string | null = null;

  if (hasFilter && level !== undefined) {
    if (!isComprehensionLevelAllowed(access, level)) {
      res.status(403).json({
        code: 'SMART_SEARCH_UPGRADE_REQUIRED',
        detail: `i+${level} requires Seed membership or an active 7-day trial.`,
        access,
      });
      return;
    }

    if (!access.unlimited) {
      pendingSearchHash = buildSmartSearchHash({
        userId: user.id,
        query: String(body.query?.search ?? ''),
        level,
        mode,
        filtersKey: JSON.stringify(body.filters ?? {}),
        vocabularyRevision: vocab.revision,
      });
      quotaInfo = await checkSmartSearchQuota(AppDataSource, user.id, pendingSearchHash);
      if (!quotaInfo.allowed) {
        res.status(429).json({
          code: 'SMART_SEARCH_QUOTA_EXCEEDED',
          detail: 'Daily free limit reached. Continue with regular search or unlock unlimited with Seed.',
          quota: quotaInfo,
          access,
        });
        return;
      }
    }
  }

  const rawFilters = {
    ...(body.filters ?? {}),
    status: Array.isArray(body.filters?.status) && body.filters.status.length > 0 ? body.filters.status : ['ACTIVE'],
  };
  const filters = await resolveMediaFilterIds(
    await resolveGrammarFilterSlugs(clampSegmentStatus(rawFilters, req), req),
  );
  if (isGrammarAccessLimited(req)) {
    res.json(
      toSearchResponseDTO(
        {
          segments: [],
          includes: { media: {} },
          pagination: { hasMore: false, estimatedTotalHits: 0, estimatedTotalHitsRelation: 'EXACT', cursor: null },
        },
        body.include,
      ),
    );
    return;
  }
  // When i+N filtering is active and the reader left Sort on default Relevance, prefer complete, well-formed
  // sentences (`DIFFICULTY_ASC` puts `quality = GOOD` before fragments) so the top i+1 clips are real sentences.
  const effectiveSort =
    hasFilter && (!body.sort || body.sort.mode === 'RELEVANCE') ? { mode: 'DIFFICULTY_ASC' as const } : body.sort;
  const isCacheable = effectiveSort?.mode !== 'RANDOM';
  const responseCacheKey = isCacheable
    ? `${user.id}:${vocab.revision}:${JSON.stringify({
        q: body.query ?? null,
        f: filters,
        c: hasFilter ? { level, mode } : null,
        s: effectiveSort ?? null,
        cur: body.cursor ?? null,
        take: body.take ?? null,
        pm: body.preferMedia ?? null,
        inc: body.include ?? null,
      })}`
    : null;

  if (responseCacheKey) {
    const cachedPayload = getCachedSearchPayload(responseCacheKey);
    if (cachedPayload) {
      res.json(cachedPayload);
      return;
    }
  }

  const preferredMediaIds = await resolvePreferredMediaIds(effectiveSort, body.preferMedia);

  let smartSearchBusy = false;
  let searchResults: Awaited<ReturnType<typeof SegmentDocument.search>>;

  if (hasFilter && level !== undefined) {
    const clause = buildComprehensionFilterClause({
      knownIds: vocab.knownIds,
      ignoredIds: vocab.ignoredIds,
      packedKnown: vocab.packedKnown,
      packedIgnored: vocab.packedIgnored,
      level,
      mode,
    });
    const slot = await smartSearchSemaphore.run(() =>
      SegmentDocument.searchWithFilters(
        { ...body, sort: effectiveSort, filters },
        [clause],
        'strict',
        preferredMediaIds,
      ),
    );
    if (slot.busy) {
      smartSearchBusy = true;
      searchResults = await SegmentDocument.search({ ...body, filters }, 'strict', preferredMediaIds);
    } else {
      searchResults = slot.value;
    }
  } else {
    searchResults = await SegmentDocument.search({ ...body, filters }, 'strict', preferredMediaIds);
  }

  // Only consume a free quota unit when the search actually ran unfiltered-free and returned >= 1 result.
  // Busy fallbacks, errors, and empty results never count against the reader's daily quota.
  if (pendingSearchHash && !smartSearchBusy && searchResults.segments.length > 0) {
    quotaInfo = await consumeSmartSearchQuota(AppDataSource, user.id, pendingSearchHash);
  }

  const dto = toSearchResponseDTO(searchResults, body.include);
  type TokenizedSegment = (typeof dto.segments)[number] & {
    textJa?: { tokens?: AttributableToken[] };
    tokens?: AttributableToken[];
  };
  const dtoSegments = dto.segments as TokenizedSegment[];
  const pageTokens: AttributableToken[] = [];
  for (const seg of dtoSegments) {
    const tokens = seg.textJa?.tokens ?? seg.tokens;
    if (Array.isArray(tokens)) {
      for (const token of tokens) {
        pageTokens.push(token);
      }
    }
  }
  const attributedTokens = await attributeTokensOnDemand(pageTokens);

  const annotatedSegments = dtoSegments.map((seg) => {
    const tokens = seg.textJa?.tokens ?? seg.tokens;
    const wordIdSet = new Set<number>();
    const unknownTokenIndices: number[] = [];
    const unknownTokens: Array<{ idx: number; wordId: number; word: string }> = [];
    const unknownWords: string[] = [];
    const seenUnknown = new Set<number>();
    if (Array.isArray(tokens)) {
      for (let i = 0; i < tokens.length; i++) {
        const tok = tokens[i];
        if (!tok) continue;
        const wid = isCountableToken(tok) ? (attributedTokens.get(tokenAttributionCacheKey(tok)) ?? null) : null;
        if (wid !== null) {
          wordIdSet.add(wid);
          if (!vocab.ignoredSet.has(wid) && !vocab.knownSet.has(wid)) {
            const label = tok.d || tok.s;
            unknownTokenIndices.push(i);
            unknownTokens.push({ idx: i, wordId: wid, word: label });
            if (!seenUnknown.has(wid)) {
              seenUnknown.add(wid);
              unknownWords.push(label);
            }
          }
        }
      }
    }
    const wordIds = wordIdSet.size > 0 ? [...wordIdSet].sort((a, b) => a - b) : undefined;
    const baseComp = computeComprehension(wordIds, vocab.knownSet, vocab.ignoredSet);
    const comprehension = baseComp ? { ...baseComp, unknownTokenIndices, unknownTokens, unknownWords } : null;
    return { ...seg, comprehension };
  });

  const payload = {
    ...dto,
    segments: annotatedSegments,
    smartSearch: {
      busy: smartSearchBusy,
      revision: vocab.revision,
      knownCount: vocab.knownIds.length,
      access,
      ...(quotaInfo ? { quota: quotaInfo } : {}),
    },
  };

  if (responseCacheKey && !smartSearchBusy) {
    setCachedSearchPayload(responseCacheKey, payload);
  }

  res.json(payload);
}

/** On-demand single-pass counts per class (`i+0..i+3`, capped at 1,000) for the Smart Search chip. */
export async function getComprehensionCounts(req: Request, res: Response): Promise<void> {
  const user = req.user;
  if (!user) {
    res.status(401).json({ code: 'UNAUTHORIZED', detail: 'Sign in required.' });
    return;
  }
  if (!isSmartSearchEnabled()) {
    res.status(503).json({ code: 'SMART_SEARCH_DISABLED', detail: 'Smart Search is currently disabled.' });
    return;
  }

  const body = req.body ?? {};
  const rawFilters = {
    ...(body.filters ?? {}),
    status: Array.isArray(body.filters?.status) && body.filters.status.length > 0 ? body.filters.status : ['ACTIVE'],
  };
  const [vocab, filters] = await Promise.all([
    getCachedUserVocabulary(AppDataSource, user.id, user.vocabularyRevision ?? 0),
    resolveGrammarFilterSlugs(clampSegmentStatus(rawFilters, req), req).then((resolved) =>
      resolveMediaFilterIds(resolved),
    ),
  ]);

  const cacheKey = `${user.id}:${vocab.revision}:${JSON.stringify({ q: body.query ?? null, f: filters })}`;
  const cachedCounts = getCachedCounts(cacheKey);
  if (cachedCounts) {
    res.json({
      counts: cachedCounts,
      cappedAt: 1000,
      revision: vocab.revision,
    });
    return;
  }

  const slot = await smartSearchSemaphore.run(() =>
    SegmentDocument.comprehensionCounts(
      { ...body, filters },
      vocab.knownIds,
      vocab.ignoredIds,
      'strict',
      vocab.packedKnown,
      vocab.packedIgnored,
    ),
  );
  if (slot.busy) {
    res.status(503).json({ code: 'SMART_SEARCH_BUSY', detail: 'Smart Search is busy; try again shortly.' });
    return;
  }

  setCachedCounts(cacheKey, slot.value);

  res.json({
    counts: slot.value,
    cappedAt: 1000,
    revision: vocab.revision,
  });
}

interface MediaCompEntry {
  mediaPublicId: string;
  knownWordPct: number;
  knownSentencePct: number;
  i1SentencePct: number;
  i0Count: number;
  i1Count: number;
  totalRated: number;
}

/** Per-user, per-title comprehension LRU cache (invalidated automatically when `vocabularyRevision` bumps). */
const MEDIA_COMP_CACHE_MAX = 2_000;
const MEDIA_COMP_CACHE_TTL_MS = 10 * 60 * 1000;
const mediaCompCache = new Map<string, { value: MediaCompEntry; expiresAt: number }>();

function getCachedMediaComp(key: string): MediaCompEntry | null {
  const hit = mediaCompCache.get(key);
  if (!hit) return null;
  if (hit.expiresAt <= Date.now()) {
    mediaCompCache.delete(key);
    return null;
  }
  mediaCompCache.delete(key);
  mediaCompCache.set(key, hit);
  return hit.value;
}

function setCachedMediaComp(key: string, value: MediaCompEntry): void {
  mediaCompCache.delete(key);
  mediaCompCache.set(key, { value, expiresAt: Date.now() + MEDIA_COMP_CACHE_TTL_MS });
  if (mediaCompCache.size > MEDIA_COMP_CACHE_MAX) {
    const oldest = mediaCompCache.keys().next().value;
    if (oldest !== undefined) mediaCompCache.delete(oldest);
  }
}

/**
 * Per-title comprehension stats (`% known words`, `% i+0`, `% i+1`, `i+1` count) for `/media` and title headers.
 * Accepts up to 60 `mediaPublicIds` per call; serves cached titles in 0 ms and computes only uncached ones in one ES pass.
 */
export async function getMediaComprehension(req: Request, res: Response): Promise<void> {
  const user = req.user;
  if (!user) {
    res.status(401).json({ code: 'UNAUTHORIZED', detail: 'Sign in required.' });
    return;
  }
  if (!isSmartSearchEnabled()) {
    res.status(503).json({ code: 'SMART_SEARCH_DISABLED', detail: 'Smart Search is currently disabled.' });
    return;
  }

  const rawIds = Array.isArray(req.body?.mediaPublicIds) ? (req.body.mediaPublicIds as unknown[]) : [];
  const publicIds = [...new Set(rawIds.filter((x): x is string => typeof x === 'string' && x.length > 0))].slice(0, 60);
  if (publicIds.length === 0) {
    res.json({ media: {}, revision: user.vocabularyRevision ?? 0 });
    return;
  }

  const vocab = await getCachedUserVocabulary(AppDataSource, user.id, user.vocabularyRevision ?? 0);
  const result: Record<string, MediaCompEntry> = {};
  const missingPublicIds: string[] = [];

  for (const pid of publicIds) {
    const cached = getCachedMediaComp(`${user.id}:${vocab.revision}:${pid}`);
    if (cached) result[pid] = cached;
    else missingPublicIds.push(pid);
  }

  if (missingPublicIds.length > 0) {
    const mediaRows = await Media.createQueryBuilder('m')
      .select(['m.id', 'm.publicId'])
      .where('m.publicId IN (:...pids)', { pids: missingPublicIds })
      .getMany();

    const idToPublic = new Map<number, string>();
    for (const m of mediaRows) idToPublic.set(m.id, m.publicId);

    if (idToPublic.size > 0) {
      const slot = await smartSearchSemaphore.run(() =>
        SegmentDocument.mediaComprehensionStats(
          [...idToPublic.keys()],
          vocab.knownIds,
          vocab.ignoredIds,
          vocab.packedKnown,
          vocab.packedIgnored,
        ),
      );
      if (slot.busy) {
        res.status(503).json({ code: 'SMART_SEARCH_BUSY', detail: 'Smart Search is busy; try again shortly.' });
        return;
      }

      for (const [mid, pid] of idToPublic.entries()) {
        const stats = slot.value.get(mid) ?? {
          knownWordPct: 0,
          knownSentencePct: 0,
          i1SentencePct: 0,
          i0Count: 0,
          i1Count: 0,
          totalRated: 0,
        };
        const entry: MediaCompEntry = { mediaPublicId: pid, ...stats };
        result[pid] = entry;
        setCachedMediaComp(`${user.id}:${vocab.revision}:${pid}`, entry);
      }
    }
  }

  res.json({ media: result, revision: vocab.revision });
}
