import { grammarName } from '#shared/utils/grammarName';
import { stableCacheKey } from '~~/server/utils/cacheKey';
import { DICTIONARY_CACHE_SECONDS } from '~~/server/utils/dictionaryRoute';
import { buildInternalBackendHeaders, internalBackendUrl } from '~~/server/utils/internalBackend';

// Grammar lessons are addressed by their Japanese name (`/grammar/です`) and stored by slug (`desu`). The directory
// is every lesson's slug, name and level, read from the backend's level indexes and cached like them, so a lesson
// address resolves without another backend call.

export const GRAMMAR_LEVELS = ['N5', 'N4', 'N3', 'N2', 'N1'] as const;
export type GrammarLevel = (typeof GRAMMAR_LEVELS)[number];

export interface BackendGrammarIndex {
  level: GrammarLevel;
  levels: Array<{ level: GrammarLevel; points: number }>;
  units: Array<{ number: number; title: string; points: Array<{ slug: string; pattern: string }> }>;
}

export interface GrammarDirectoryEntry {
  slug: string;
  name: string;
  level: GrammarLevel;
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

export async function fetchGrammarDirectory(): Promise<GrammarDirectoryEntry[]> {
  const first = await fetchBackendGrammarIndex('N5');
  const levels = first.levels.filter((item) => item.points > 0).map((item) => item.level);
  const indexes = await Promise.all(levels.map((level) => (level === 'N5' ? first : fetchBackendGrammarIndex(level))));
  return indexes.flatMap((index, at) =>
    index.units.flatMap((unit) =>
      unit.points.map((point) => ({
        slug: point.slug,
        name: grammarName(point.slug, point.pattern),
        level: levels[at]!,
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
