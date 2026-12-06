import { SegmentDocument } from '@app/services/search/SegmentDocument';
import { resolveMatchMode } from '@app/services/search/segmentDocument/SegmentQuery';
import type { Search, GetSearchStats, SearchWords } from 'generated/routes/search';
import { toSearchResponseDTO } from './mappers/searchMapper';
import {
  clampSegmentStatus,
  resolveGrammarFilterSlugs,
  resolveMediaFilterIds,
  resolvePreferredMediaIds,
} from './searchFilters';

export const search: Search = async ({ body }, respond, req) => {
  const filters = await resolveMediaFilterIds(
    await resolveGrammarFilterSlugs(clampSegmentStatus(body.filters, req), req),
  );
  const preferredMediaIds = await resolvePreferredMediaIds(body.sort, body.preferMedia);
  const searchResults = await SegmentDocument.search({ ...body, filters }, 'strict', preferredMediaIds);
  return respond.with200().body(toSearchResponseDTO(searchResults, body.include));
};

export const getSearchStats: GetSearchStats = async ({ body }, respond, req) => {
  const filters = await resolveMediaFilterIds(
    await resolveGrammarFilterSlugs(clampSegmentStatus(body.filters, req), req),
  );
  const stats = await SegmentDocument.searchStats({ ...body, filters });
  return respond.with200().body(toSearchResponseDTO(stats, body.include));
};

export const searchWords: SearchWords = async ({ body }, respond, req) => {
  const filters = await resolveMediaFilterIds(
    await resolveGrammarFilterSlugs(clampSegmentStatus(body.filters, req), req),
  );
  const searchResults = await SegmentDocument.wordsMatched(body.query.words, resolveMatchMode(body.query), filters);
  return respond.with200().body(toSearchResponseDTO(searchResults, body.include));
};
