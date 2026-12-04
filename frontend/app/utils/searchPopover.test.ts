import { describe, expect, it } from 'vitest';
import type { SearchableGrammarPoint } from '~/utils/grammar';
import {
  applyExactToQuery,
  applyExcludeToQuery,
  buildFilterOptions,
  canExcludeQuery,
  detectTypedOperator,
  extractGrammarTypedPrefix,
  filterGrammarCatalog,
  isExactWrapped,
  unwrapExact,
} from './searchPopover';

const SAMPLE_POINTS: SearchableGrammarPoint[] = [
  {
    slug: 'te-mo-ii',
    searchSlug: 'te-mo-ii',
    name: 'てもいい',
    pattern: '〜てもいい',
    meaning: 'may, it is fine to',
    level: 'N5',
    sentences: 420,
  },
  {
    slug: 'nakereba-naranai',
    searchSlug: 'nakereba-naranai',
    name: 'なければならない',
    pattern: '〜なければならない・〜なくてはいけない',
    meaning: 'must, have to',
    level: 'N5',
    sentences: 810,
  },
  {
    slug: 'kara-because',
    searchSlug: 'kara-because',
    name: 'から-理由',
    pattern: 'から',
    meaning: 'because, since',
    level: 'N5',
    sentences: 1200,
  },
  {
    slug: 'ba-form',
    searchSlug: 'ba-form',
    name: 'ば',
    pattern: '〜ば',
    meaning: 'if, provided that',
    level: 'N4',
    sentences: 500,
  },
];

describe('exact helpers', () => {
  it('detects straight and curly wrapped phrases', () => {
    expect(isExactWrapped('"食べる"')).toBe(true);
    expect(isExactWrapped('\u201C食べる\u201D')).toBe(true);
    expect(isExactWrapped('食べる')).toBe(false);
    expect(isExactWrapped('"食べる" "飲む"')).toBe(false);
  });

  it('inserts empty quotes with caret inside when the box is empty', () => {
    expect(applyExactToQuery('')).toEqual({ query: '""', cursor: 1, submit: false });
  });

  it('wraps text and submits, or unwraps already-exact text and submits', () => {
    expect(applyExactToQuery('食べる')).toEqual({ query: '"食べる"', cursor: 5, submit: true });
    expect(applyExactToQuery('"食べる"')).toEqual({ query: '食べる', cursor: 3, submit: true });
    expect(unwrapExact('"食べる"')).toBe('食べる');
  });
});

describe('exclude helpers', () => {
  it('requires at least one positive token and no explicit boolean operators', () => {
    expect(canExcludeQuery('')).toBe(false);
    expect(canExcludeQuery('-車')).toBe(false);
    expect(canExcludeQuery('食べる OR 飲む')).toBe(false);
    expect(canExcludeQuery('(食べる)')).toBe(false);
    expect(canExcludeQuery('走る')).toBe(true);
    expect(canExcludeQuery('走る -車')).toBe(true);
  });

  it('appends a negation prefix cleanly without doubling it', () => {
    expect(applyExcludeToQuery('走る')).toEqual({ query: '走る -', cursor: 4, submit: false });
    expect(applyExcludeToQuery('走る -')).toEqual({ query: '走る -', cursor: 4, submit: false });
  });
});

describe('typed operator detection', () => {
  it('extracts grammar: prefix at start or after existing terms', () => {
    expect(extractGrammarTypedPrefix('grammar:n5')).toEqual({ active: true, filter: 'n5', baseQuery: '' });
    expect(extractGrammarTypedPrefix('食べる grammar:ても')).toEqual({
      active: true,
      filter: 'ても',
      baseQuery: '食べる',
    });
    expect(extractGrammarTypedPrefix('食べる')).toEqual({ active: false, filter: '', baseQuery: '食べる' });
  });

  it('detects typed exact, contains, exclude, and grammar prefixes', () => {
    expect(detectTypedOperator('"食べる')).toBe('exact');
    expect(detectTypedOperator('*糊*')).toBe('contains');
    expect(detectTypedOperator('走る -')).toBe('exclude');
    expect(detectTypedOperator('grammar:')).toBe('grammar');
    expect(detectTypedOperator('食べる')).toBeNull();
  });
});

describe('buildFilterOptions', () => {
  it('disables exclude when box is empty and disables exact while contains is active', () => {
    const empty = buildFilterOptions({ query: '', matchMode: null, grammarSlugs: [] });
    expect(empty.find((o) => o.kind === 'exclude')?.enabled).toBe(false);
    expect(empty.find((o) => o.kind === 'exact')?.enabled).toBe(true);

    const contains = buildFilterOptions({ query: '糊', matchMode: 'CONTAINS', grammarSlugs: [] });
    expect(contains.find((o) => o.kind === 'exact')?.enabled).toBe(false);
    expect(contains.find((o) => o.kind === 'contains')?.active).toBe(true);
  });

  it('builds dynamic previews when text is typed', () => {
    const options = buildFilterOptions({ query: '食べる', matchMode: null, grammarSlugs: ['te-mo-ii'] });
    expect(options.find((o) => o.kind === 'exact')?.preview).toBe('"食べる"');
    expect(options.find((o) => o.kind === 'contains')?.preview).toBe('食べる');
    expect(options.find((o) => o.kind === 'exclude')?.preview).toBe('食べる -…');
    expect(options.find((o) => o.kind === 'grammar')?.active).toBe(true);
  });
});

describe('filterGrammarCatalog', () => {
  it('filters by JLPT level (n5/n4) so typing grammar:n5 narrows the menu cleanly', () => {
    expect(filterGrammarCatalog(SAMPLE_POINTS, 'n5').map((p) => p.slug)).toEqual([
      'te-mo-ii',
      'nakereba-naranai',
      'kara-because',
    ]);
    expect(filterGrammarCatalog(SAMPLE_POINTS, 'N4').map((p) => p.slug)).toEqual(['ba-form']);
  });

  it('matches Japanese pattern (ignoring 〜), romaji slug, and English meaning', () => {
    expect(filterGrammarCatalog(SAMPLE_POINTS, 'てもいい').map((p) => p.slug)).toEqual(['te-mo-ii']);
    expect(filterGrammarCatalog(SAMPLE_POINTS, 'temoii').map((p) => p.slug)).toEqual(['te-mo-ii']);
    expect(filterGrammarCatalog(SAMPLE_POINTS, 'must').map((p) => p.slug)).toEqual(['nakereba-naranai']);
    expect(filterGrammarCatalog(SAMPLE_POINTS, 'because').map((p) => p.slug)).toEqual(['kara-because']);
  });
});
