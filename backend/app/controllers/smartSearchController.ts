import type { Request, Response } from 'express';
import { AppDataSource } from '@config/database';
import { Tier } from '@app/models';
import { SegmentDocument } from '@app/services/search/SegmentDocument';
import {
  buildComprehensionFilterClause,
  isSmartSearchEnabled,
  smartSearchSemaphore,
  type ComprehensionLevel,
  type ComprehensionMode,
} from '@app/services/search/segmentDocument/comprehensionFilter';
import { attributeToken, computeComprehension } from '@app/services/search/segmentDocument/wordAttribution';
import { loadWordAttributionLookup } from '@app/services/search/segmentDocument/wordAttributionLookup';
import { getCachedUserVocabulary } from '@app/services/vocabulary/repository';
import {
  buildSmartSearchHash,
  checkSmartSearchQuota,
  consumeSmartSearchQuota,
  isComprehensionLevelAllowed,
  resolveSmartSearchAccess,
} from '@app/services/vocabulary/quota';
import { toSearchResponseDTO } from './mappers/searchMapper';
import { clampSegmentStatus, resolveMediaFilterIds, resolvePreferredMediaIds } from './searchFilters';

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

  const [tier, vocab, wordLookup] = await Promise.all([
    user.tierId ? Tier.findOne({ where: { id: user.tierId } }) : Promise.resolve(null),
    getCachedUserVocabulary(AppDataSource, user.id, user.vocabularyRevision ?? 0),
    loadWordAttributionLookup(),
  ]);

  const access = resolveSmartSearchAccess(user, tier?.features);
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
  const filters = await resolveMediaFilterIds(clampSegmentStatus(rawFilters, req));
  // When i+N filtering is active and the reader left Sort on default Relevance, prefer complete, well-formed
  // sentences (`DIFFICULTY_ASC` puts `quality = GOOD` before fragments) so the top i+1 clips are real sentences.
  const effectiveSort =
    hasFilter && (!body.sort || body.sort.mode === 'RELEVANCE') ? { mode: 'DIFFICULTY_ASC' as const } : body.sort;
  const preferredMediaIds = await resolvePreferredMediaIds(effectiveSort, body.preferMedia);

  let smartSearchBusy = false;
  let searchResults;

  if (hasFilter && level !== undefined) {
    const clause = buildComprehensionFilterClause({
      knownIds: vocab.knownIds,
      ignoredIds: vocab.ignoredIds,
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
  const annotatedSegments = dto.segments.map((seg: any) => {
    const tokens = seg.textJa?.tokens ?? seg.tokens;
    const wordIdSet = new Set<number>();
    const unknownTokenIndices: number[] = [];
    const unknownTokens: Array<{ idx: number; wordId: number; word: string }> = [];
    const unknownWords: string[] = [];
    const seenUnknown = new Set<number>();
    if (Array.isArray(tokens)) {
      for (let i = 0; i < tokens.length; i++) {
        const wid = attributeToken(tokens[i], wordLookup);
        if (wid !== null) {
          wordIdSet.add(wid);
          if (!vocab.ignoredSet.has(wid) && !vocab.knownSet.has(wid)) {
            const label = tokens[i].d || tokens[i].s;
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

  res.json({
    ...dto,
    segments: annotatedSegments,
    smartSearch: {
      busy: smartSearchBusy,
      revision: vocab.revision,
      knownCount: vocab.knownIds.length,
      access,
      ...(quotaInfo ? { quota: quotaInfo } : {}),
    },
  });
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
    resolveMediaFilterIds(clampSegmentStatus(rawFilters, req)),
  ]);

  const slot = await smartSearchSemaphore.run(() =>
    SegmentDocument.comprehensionCounts({ ...body, filters }, vocab.knownIds, vocab.ignoredIds),
  );
  if (slot.busy) {
    res.status(503).json({ code: 'SMART_SEARCH_BUSY', detail: 'Smart Search is busy; try again shortly.' });
    return;
  }

  res.json({
    counts: slot.value,
    cappedAt: 1000,
    revision: vocab.revision,
  });
}
