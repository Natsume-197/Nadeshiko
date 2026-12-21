import { describe, expect, it } from 'vitest';
import { SegmentQuery } from '@app/services/search/segmentDocument/SegmentQuery';
import type { SearchFiltersOutput } from 'generated/outputTypes';

const filters = { status: ['ACTIVE'] } as unknown as SearchFiltersOutput;

/** Every `query_string.query` the search would send to Elasticsearch. */
function queryStrings(search: string, matchMode: 'WORD' | 'EXACT' | 'CONTAINS' = 'WORD'): string[] {
  const { must } = SegmentQuery.buildSearchMust({ query: { search, matchMode }, filters } as never, 'strict');
  const found: string[] = [];
  const walk = (node: unknown) => {
    if (Array.isArray(node)) return node.forEach(walk);
    if (!node || typeof node !== 'object') return;
    for (const [key, value] of Object.entries(node)) {
      if (key === 'query_string') found.push((value as { query: string }).query);
      else walk(value);
    }
  };
  walk(must);
  return found;
}

describe('a search box query with query_string syntax', () => {
  // `grammarPoints:<slug>` filtered by grammar without passing the grammar gate.
  it('cannot name an index field', () => {
    const queries = queryStrings('grammarPoints:te-form');
    expect(queries.length).toBeGreaterThan(0);
    for (const query of queries) expect(query).toBe('grammarPoints\\:te-form');
  });

  it('cannot run a regex, a fuzzy or proximity match, a boost or a range', () => {
    for (const query of queryStrings('/.*a.*e.*/ 猫~2 犬^5 [a TO z] {a TO z}')) {
      expect(query).toBe('\\/.*a.*e.*\\/ 猫\\~2 犬\\^5 \\[a TO z\\] \\{a TO z\\}');
    }
  });

  it('cannot undo an escape with its own backslash', () => {
    for (const query of queryStrings('\\:x')) expect(query).toBe('\\\\\\:x');
  });

  it('cannot leave an exact phrase to reach a field', () => {
    for (const query of queryStrings('a" OR textEn:b "', 'EXACT')) {
      expect(query).not.toMatch(/(^|[^\\])textEn:/);
    }
  });

  it('keeps phrases, AND/OR/NOT and wildcards', () => {
    for (const query of queryStrings('"見る" OR 食べ* NOT 飲む')) expect(query).toBe('"見る" OR 食べ* NOT 飲む');
  });
});
