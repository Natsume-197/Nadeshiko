import { grammarName } from '#shared/utils/grammarName';
import { stableCacheKey } from '~~/server/utils/cacheKey';
import { DICTIONARY_CACHE_SECONDS } from '~~/server/utils/dictionaryRoute';
import { buildInternalBackendHeaders, internalBackendUrl } from '~~/server/utils/internalBackend';

// Grammar lessons are addressed by their Japanese name (`/grammar/です`) and stored by slug (`desu`). The directory
// is every lesson's slug, name and level, read from the backend's level indexes and cached like them, so a lesson
// address resolves without another backend call.

export const GRAMMAR_LEVELS = ['N5', 'N4', 'N3', 'N2', 'N1'] as const;
export type GrammarLevel = (typeof GRAMMAR_LEVELS)[number];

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
  level: GrammarLevel;
  sentences: number;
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
 * Every grammar lesson a search can be filtered by, across all active JLPT levels, for the search bar filter popover:
 * the ones that search on their own, and the ones that search as another point (〜ている ① and ② both filter by
 * `te-iru`, which is search-only and has no lesson to list).
 */
export async function fetchSearchableGrammarPoints(): Promise<SearchableGrammarPoint[]> {
  const levels = await fetchAllLevelIndexes();
  return levels.flatMap(({ level, index }) =>
    index.units.flatMap((unit) =>
      unit.points
        .filter(
          (point) => point.search !== false || (point.searchSlug !== undefined && point.searchSlug !== point.slug),
        )
        .map((point) => ({
          slug: point.slug,
          searchSlug: point.searchSlug ?? point.slug,
          name: grammarName(point.slug, point.pattern),
          pattern: point.pattern,
          meaning: point.meaning ?? '',
          level,
          sentences: point.sentences ?? 0,
        })),
    ),
  );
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
