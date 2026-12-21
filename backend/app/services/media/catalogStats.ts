import type { Media } from '@app/models/Media';
import { SegmentDocument } from '@app/services/search/SegmentDocument';
import { SmartSearchSemaphore } from '@app/services/search/segmentDocument/comprehensionFilter';
import { logger } from '@config/log';
import { Cache, createCacheNamespace } from '@lib/cache';

const cache = createCacheNamespace('catalog-stats');
const slots = new SmartSearchSemaphore(2);
const keys = ['wordCount', 'uniqueWordCount', 'characterCount', 'avgSentenceLength'] as const;
type Figures = Pick<Media, (typeof keys)[number]>;
const cacheKey = (row: Media) => `${row.id}:${row.segmentCount}`;

/** Newly indexed titles can be browsed before the next title_stats backfill.
 * Use the same empty-vocabulary aggregation, never a reader's comprehension data.
 */
async function populate(rows: Media[]) {
  const missing = rows.filter((row) => !Cache.get(cache, cacheKey(row)));
  if (!missing.length) return;
  try {
    const stats = await SegmentDocument.mediaComprehensionStats(
      missing.map((row) => row.id),
      [],
      [],
    );
    for (const row of missing) {
      const entry = stats.get(row.id);
      const figures: Figures = {};
      if (entry && (entry.totalRated || entry.characterCount)) {
        for (const key of keys) figures[key] = entry[key];
      }
      Cache.set(cache, cacheKey(row), figures, 300_000);
    }
  } catch (err) {
    logger.warn({ err }, 'Catalog figures unavailable');
    for (const row of missing) Cache.set(cache, cacheKey(row), {}, 30_000);
  }
}

export async function fillCatalogStats(rows: Media[]): Promise<void> {
  const incomplete = rows.filter((row) => row.segmentCount > 0 && keys.some((key) => row[key] == null));
  if (!incomplete.length) return;
  const missing = incomplete.filter((row) => !Cache.get(cache, cacheKey(row)));
  if (missing.length) {
    // Bound optional work on public requests. A slow batch can still warm the cache.
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        slots.run(() => populate(missing), 50),
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, 500);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }
  for (const row of incomplete) {
    const figures = Cache.get<Figures>(cache, cacheKey(row));
    if (!figures) continue;
    for (const key of keys) row[key] ??= figures[key] ?? null;
  }
}
