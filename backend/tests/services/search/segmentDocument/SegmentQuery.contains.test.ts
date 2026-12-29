import { describe, expect, it } from 'vitest';
import { SegmentQuery, resolveMatchMode } from '@app/services/search/segmentDocument/SegmentQuery';
import type { SearchFiltersOutput } from 'generated/outputTypes';

const filters = { status: ['ACTIVE'], category: ['ANIME'] } as unknown as SearchFiltersOutput;

const HOLD_BACK_FRAGMENTS = { filter: { term: { quality: 2 } }, weight: 0.5 };

/** A search without a length range: ordinary length first, and lines that are no good as an example held back. */
function scored(query: unknown) {
  return {
    function_score: {
      query,
      functions: [
        { gauss: { characterCount: { origin: 27, offset: 10, scale: 15, decay: 0.5 } } },
        { filter: { term: { quality: 1 } }, weight: 0.8 },
        HOLD_BACK_FRAGMENTS,
      ],
      score_mode: 'multiply',
      boost_mode: 'multiply',
    },
  };
}

/** With a length range of the reader's own, only fragments are held back. */
function scoredInRange(query: unknown) {
  return {
    function_score: { query, functions: [HOLD_BACK_FRAGMENTS], score_mode: 'multiply', boost_mode: 'multiply' },
  };
}

/** The DSL `buildContains` should emit for one term: wildcard, or the Japanese exact phrase. */
function containsClause(term: string) {
  const kanji = /[\u4e00-\u9faf]/.test(term);
  const hiragana = /[\u3040-\u309f]/.test(term);
  const katakana = /[\u30a0-\u30ff]/.test(term);
  const boosts =
    kanji || katakana
      ? { j: 10, b: 5, n: 4, k: 0 }
      : hiragana
        ? { j: 10, b: 5, n: 4, k: 3 }
        : { j: 2, b: 1, n: 2, k: 3 };
  const queryString = (
    fields: string[],
    analyzer: string | undefined,
    quoteAnalyzer: string | undefined,
    analyzeWildcard: boolean,
  ) => ({
    query_string: {
      query: `"${term.replace(/[\\:/~^[\]{}]/g, '\\$&')}"`,
      analyze_wildcard: analyzeWildcard,
      allow_leading_wildcard: false,
      fuzzy_transpositions: false,
      fields,
      analyzer,
      default_operator: 'AND' as const,
      quote_analyzer: quoteAnalyzer,
      quote_field_suffix: undefined,
    },
  });
  const surface = queryString(
    [`textJa^${boosts.j}`, `textJa.baseform^${boosts.b}`, `textJa.normalized^${boosts.n}`],
    undefined,
    'ja_surface_search_analyzer',
    true,
  );
  const phrase =
    boosts.k > 0
      ? {
          dis_max: {
            queries: [surface, queryString([`textJa.kana^${boosts.k}`], 'ja_kana_search_analyzer', undefined, false)],
            tie_breaker: 0.1,
          },
        }
      : surface;
  return {
    bool: {
      should: [{ wildcard: { textJa: { value: `*${term.replace(/[\\*?]/g, '\\$&')}*` } } }, phrase],
      minimum_should_match: 1,
    },
  };
}

function mustFor(query: Record<string, unknown>, extraFilters: Partial<SearchFiltersOutput> = {}) {
  return SegmentQuery.buildSearchMust({ query, filters: { ...filters, ...extraFilters } } as never, 'strict').must;
}

describe('resolveMatchMode', () => {
  it('defaults to word search', () => {
    expect(resolveMatchMode(undefined)).toBe('WORD');
    expect(resolveMatchMode({})).toBe('WORD');
  });

  it('maps the legacy exactMatch flag', () => {
    expect(resolveMatchMode({ exactMatch: true })).toBe('EXACT');
    expect(resolveMatchMode({ exactMatch: false })).toBe('WORD');
  });

  it('lets matchMode win over exactMatch', () => {
    expect(resolveMatchMode({ exactMatch: true, matchMode: 'CONTAINS' })).toBe('CONTAINS');
    expect(resolveMatchMode({ exactMatch: true, matchMode: 'WORD' })).toBe('WORD');
  });
});

describe('SegmentQuery.buildSearchMust in CONTAINS mode', () => {
  it('wraps a wildcard or the Japanese phrase in the sentence scoring', () => {
    expect(mustFor({ search: '糊', matchMode: 'CONTAINS' })).toEqual([scored(containsClause('糊'))]);
  });

  it.each([{ min: 5 }, { max: 12 }])('leaves length out of the scoring when the reader set a range: %o', (range) => {
    expect(mustFor({ search: '糊', matchMode: 'CONTAINS' }, { segmentLengthChars: range } as never)).toEqual([
      scoredInRange(containsClause('糊')),
    ]);
  });

  it('requires every space-separated term, dropping quotes', () => {
    expect(
      mustFor({ search: '"糊"  血 ', matchMode: 'CONTAINS' }, { segmentLengthChars: { min: 1 } } as never),
    ).toEqual([scoredInRange({ bool: { must: [containsClause('糊'), containsClause('血')] } })]);
  });

  it('escapes the reader wildcard characters and backslash', () => {
    expect(mustFor({ search: 'a*b?c\\d', matchMode: 'CONTAINS' }, { segmentLengthChars: { min: 1 } } as never)).toEqual(
      [scoredInRange(containsClause('a*b?c\\d'))],
    );
  });

  it('applies NFKC like the index analyzer (half-width katakana, full-width digits)', () => {
    expect(mustFor({ search: 'ﾉﾘ１', matchMode: 'CONTAINS' }, { segmentLengthChars: { min: 1 } } as never)).toEqual([
      scoredInRange(containsClause('ノリ1')),
    ]);
  });

  it('keeps leading-minus exclusions as word searches ahead of the contains clause', () => {
    const must = mustFor({ search: '糊 -血糊', matchMode: 'CONTAINS' }, { segmentLengthChars: { min: 1 } } as never);
    expect(must).toHaveLength(2);
    expect(JSON.stringify(must[0])).toContain('must_not');
    expect(JSON.stringify(must[0])).toContain('血糊');
    expect(must[1]).toEqual(scoredInRange(containsClause('糊')));
  });

  it('matches nothing when only quotes are left', () => {
    expect(mustFor({ search: '""', matchMode: 'CONTAINS' }, { segmentLengthChars: { min: 1 } } as never)).toEqual([
      scoredInRange({ match_none: {} }),
    ]);
  });

  it('does not change word search', () => {
    const word = mustFor({ search: '糊' });
    expect(mustFor({ search: '糊', matchMode: 'WORD' })).toEqual(word);
    expect(JSON.stringify(word)).not.toContain('"wildcard":');
  });
});

describe('a leading-wildcard Japanese query (`*憬*`)', () => {
  const ranged = { segmentLengthChars: { min: 1 } } as never;

  it.each([
    ['*憬*', '憬'],
    ['*憬', '憬'],
    ['**憬**', '憬'],
    ['＊憬＊', '憬'],
  ])('reads %s in word search as contains', (search, term) => {
    expect(mustFor({ search }, ranged)).toEqual([scoredInRange(containsClause(term))]);
  });

  it('requires every leading-wildcard term', () => {
    expect(mustFor({ search: '*憬* *血*' }, ranged)).toEqual([
      scoredInRange({ bool: { must: [containsClause('憬'), containsClause('血')] } }),
    ]);
  });

  it('drops the end stars in contains mode too, but keeps inner ones literal', () => {
    expect(mustFor({ search: '*憬*', matchMode: 'CONTAINS' }, ranged)).toEqual([scoredInRange(containsClause('憬'))]);
    expect(mustFor({ search: '*憧*憬*', matchMode: 'CONTAINS' }, ranged)).toEqual([
      scoredInRange(containsClause('憧*憬')),
    ]);
  });

  it.each([
    ['憬*', 'a trailing wildcard, which word search already supports'],
    ['*cat*', 'no Japanese text'],
    ['*憬* 好き', 'a plain word next to it'],
    ['*憬?', 'a `?` wildcard'],
  ])('leaves %s to word search (%s)', (search) => {
    expect(JSON.stringify(mustFor({ search }, ranged))).not.toContain('"wildcard":');
  });

  it('keeps it a word search in exact mode', () => {
    expect(JSON.stringify(mustFor({ search: '*憬*', exactMatch: true }, ranged))).not.toContain('"wildcard":');
  });

  it('keeps exclusions next to it', () => {
    const must = mustFor({ search: '*憬* -憧憬' }, ranged);
    expect(must).toHaveLength(2);
    expect(JSON.stringify(must[0])).toContain('must_not');
    expect(must[1]).toEqual(scoredInRange(containsClause('憬')));
  });
});

describe('SegmentQuery.buildSearchStatsCacheKey match mode', () => {
  const key = (query: Record<string, unknown>) =>
    SegmentQuery.buildSearchStatsCacheKey({ query, filters } as never, 'strict');

  it('separates contains from word and exact', () => {
    const contains = key({ search: '糊', matchMode: 'CONTAINS' });
    expect(contains).not.toBe(key({ search: '糊' }));
    expect(contains).not.toBe(key({ search: '糊', exactMatch: true }));
  });

  it('shares a key between exactMatch and matchMode EXACT', () => {
    expect(key({ search: '糊', exactMatch: true })).toBe(key({ search: '糊', matchMode: 'EXACT' }));
    expect(key({ search: '糊' })).toBe(key({ search: '糊', matchMode: 'WORD' }));
  });
});

describe('SegmentQuery.buildTermQuery (batch word search)', () => {
  it('counts inside words in contains mode and for a leading-wildcard word', () => {
    expect(SegmentQuery.buildTermQuery('憬', 'CONTAINS', 'strict')).toEqual(containsClause('憬'));
    expect(SegmentQuery.buildTermQuery('*憬*', 'WORD', 'strict')).toEqual(containsClause('憬'));
  });

  it('also matches a multi-morpheme Japanese phrase, and not translations', () => {
    const clause = SegmentQuery.buildTermQuery('行っていた', 'CONTAINS', 'strict');
    expect(clause).toEqual(containsClause('行っていた'));
    expect(JSON.stringify(clause)).not.toContain('textEn');
    expect(JSON.stringify(clause)).toContain('行っていた');
    expect(JSON.stringify(clause)).toContain('ja_surface_search_analyzer');
  });

  it('keeps the multi-language word and exact queries otherwise', () => {
    expect(SegmentQuery.buildTermQuery('憬', 'WORD', 'strict')).toEqual(
      SegmentQuery.buildMultiLanguage('憬', false, 'strict'),
    );
    expect(SegmentQuery.buildTermQuery('憬', 'EXACT', 'strict')).toEqual(
      SegmentQuery.buildMultiLanguage('憬', true, 'strict'),
    );
  });
});

describe('a query of only exclusions', () => {
  it('matches every sentence, minus the excluded ones, when a length bound is set', () => {
    const must = mustFor({ search: '-血糊' }, { segmentLengthChars: { max: 20 } } as never);

    expect(must).toHaveLength(2);
    expect(Object.keys(must[0] as object)).toEqual(['bool']);
    expect(JSON.stringify(must[0])).toContain('must_not');
    expect(JSON.stringify(must[0])).toContain('血糊');
    expect(must[1]).toEqual(scoredInRange({ match_all: {} }));
  });

  it('keeps the sentence scoring when no bound is set', () => {
    const must = mustFor({ search: '-血糊 -糊' });

    expect(must).toHaveLength(2);
    expect(JSON.stringify(must[0])).toContain('血糊');
    expect(JSON.stringify(must[0])).toContain('"糊"');
    expect(must[1]).toEqual(scored({ match_all: {} }));
  });
});
