import { grammarName } from '#shared/utils/grammarName';
import { stableCacheKey } from '~~/server/utils/cacheKey';
import { DICTIONARY_CACHE_SECONDS } from '~~/server/utils/dictionaryRoute';
import { buildInternalBackendHeaders, internalBackendUrl } from '~~/server/utils/internalBackend';

// Grammar lessons are addressed by their Japanese name (`/grammar/です`) and stored by slug (`desu`). The directory
// is every lesson's slug, name and level, read from the backend's level indexes and cached like them, so a lesson
// address resolves without another backend call.

export const GRAMMAR_LEVELS = ['N5', 'N4', 'N3', 'N2', 'N1'] as const;
export type GrammarLevel = (typeof GRAMMAR_LEVELS)[number];
export const SEARCHABLE_GRAMMAR_LEVELS = ['N5', 'N4', 'N3', 'N2', 'N1', 'NON_JLPT'] as const;
export type SearchableGrammarLevel = (typeof SEARCHABLE_GRAMMAR_LEVELS)[number];

export interface BackendGrammarIndexPoint {
  slug: string;
  pattern: string;
  meaning?: string;
  order?: number;
  sentences?: number;
  search?: boolean;
  searchSlug?: string;
}

export interface BackendGrammarIndex {
  level: GrammarLevel;
  levels: Array<{ level: GrammarLevel; points: number }>;
  units: Array<{ number: number; title: string; points: BackendGrammarIndexPoint[] }>;
}

export interface GrammarDirectoryEntry {
  slug: string;
  name: string;
  level: GrammarLevel;
}

export interface SearchableGrammarPoint {
  slug: string;
  searchSlug: string;
  name: string;
  pattern: string;
  meaning: string;
  level: SearchableGrammarLevel;
  sentences: number;
}

interface BackendSearchableGrammarResponse {
  points: Array<{
    slug: string;
    searchSlug: string;
    pattern: string;
    meaning: string;
    level: SearchableGrammarLevel;
    sentences: number;
  }>;
}

export function fetchBackendGrammarIndex(level: GrammarLevel): Promise<BackendGrammarIndex> {
  const config = useRuntimeConfig();
  return $fetch<BackendGrammarIndex>(internalBackendUrl(config, '/v1/grammar'), {
    query: { level },
    headers: buildInternalBackendHeaders(config),
    timeout: 5000,
  });
}

/** A level index with each lesson's name beside its slug. */
export function withGrammarNames<T extends BackendGrammarIndex>(index: T): T {
  return {
    ...index,
    units: index.units.map((unit) => ({
      ...unit,
      points: unit.points.map((point) => ({ ...point, name: grammarName(point.slug, point.pattern) })),
    })),
  };
}

async function fetchAllLevelIndexes(): Promise<Array<{ level: GrammarLevel; index: BackendGrammarIndex }>> {
  const first = await fetchBackendGrammarIndex('N5');
  const levels = first.levels.filter((item) => item.points > 0).map((item) => item.level);
  return Promise.all(
    levels.map(async (level) => ({
      level,
      index: level === 'N5' ? first : await fetchBackendGrammarIndex(level),
    })),
  );
}

export async function fetchGrammarDirectory(): Promise<GrammarDirectoryEntry[]> {
  const levels = await fetchAllLevelIndexes();
  return levels.flatMap(({ level, index }) =>
    index.units.flatMap((unit) =>
      unit.points.map((point) => ({
        slug: point.slug,
        name: grammarName(point.slug, point.pattern),
        level,
      })),
    ),
  );
}

/**
 * Every grammar point a search can be filtered by, across N5–N1 and Non-JLPT, for the search bar filter popover:
 * full lessons that search on their own or via `search_as`, plus search-only points without lesson pages.
 */
export async function fetchSearchableGrammarPoints(): Promise<SearchableGrammarPoint[]> {
  const config = useRuntimeConfig();
  const response = await $fetch<BackendSearchableGrammarResponse>(
    internalBackendUrl(config, '/v1/grammar/searchable'),
    {
      headers: buildInternalBackendHeaders(config),
      timeout: 5000,
    },
  );
  return (response?.points ?? []).map((point) => ({
    slug: point.slug,
    searchSlug: point.searchSlug,
    name: grammarName(point.slug, point.pattern),
    pattern: point.pattern,
    meaning: point.meaning ?? '',
    level: point.level,
    sentences: point.sentences ?? 0,
  }));
}

export const grammarDirectory = defineCachedFunction(fetchGrammarDirectory, {
  name: 'grammar-directory',
  swr: true,
  // Development reads it fresh: points change while they are being written.
  maxAge: import.meta.dev ? 1 : DICTIONARY_CACHE_SECONDS,
  getKey: () => stableCacheKey('grammar-directory'),
});

export const searchableGrammarPoints = defineCachedFunction(fetchSearchableGrammarPoints, {
  name: 'grammar-searchable',
  swr: true,
  maxAge: import.meta.dev ? 1 : DICTIONARY_CACHE_SECONDS,
  getKey: () => stableCacheKey('grammar-searchable'),
});
