import type { DataSource } from 'typeorm';
import type { z } from 'zod/v4';
import { logger } from '@config/log';
import { s_SearchRequest, s_SearchResponse, s_SearchStatsRequest, s_SearchStatsResponse } from 'generated/schemas';
import { SegmentDocument } from '@app/services/search/SegmentDocument';
import type { ResolvedFilters } from '@app/services/search/segmentDocument/searchInputs';

/**
 * A kanji page's example sentences and how many sentences and titles have the kanji, stored in
 * `KanjiStoredSentences` so a visit reads them instead of searching the corpus. Every visitor sees the same answer:
 * the anonymous search the page made before (the kanji in "contains" mode, SAFE and SUGGESTIVE only, the first 8, with
 * their titles), shaped exactly as `POST /v1/search` and `POST /v1/search/stats` answer it.
 *
 * - the `jobs` role rebuilds every jōyō and JLPT kanji nightly, and every kanji already stored;
 * - a visit to a kanji with no stored row builds it once and stores it.
 */

/** How many sentences the page shows. */
export const KANJI_SENTENCES = 8;

/** The page is public and indexed: only what the sitemap may show. */
const PUBLIC_CONTENT_RATINGS = ['SAFE', 'SUGGESTIVE'] as const;

export type KanjiSentences = z.infer<typeof s_SearchResponse> & { totals: { sentences: number; titles: number } };

/** The page's search, as the site's anonymous search request reaches the search service. */
export async function buildKanjiSentences(character: string): Promise<KanjiSentences> {
  const query = { search: character, matchMode: 'CONTAINS' };
  const filters = { contentRating: [...PUBLIC_CONTENT_RATINGS] };
  // The request schemas fill the same defaults as the HTTP route; an anonymous reader only ever sees live sentences.
  const searchBody = s_SearchRequest.parse({ query, take: KANJI_SENTENCES, filters, include: ['media'] });
  const statsBody = s_SearchStatsRequest.parse({ query, filters });
  const live = (resolved: typeof searchBody.filters): ResolvedFilters =>
    ({ ...resolved, status: ['ACTIVE'] }) as ResolvedFilters;

  const [found, stats] = await Promise.all([
    SegmentDocument.search({ ...searchBody, filters: live(searchBody.filters) }, 'strict', new Set()),
    SegmentDocument.searchStats({ ...statsBody, filters: live(statsBody.filters) }),
  ]);
  // The HTTP route answers what its response schema keeps; store the same.
  const sentences = s_SearchResponse.parse(found);
  const { categories, media } = s_SearchStatsResponse.parse(stats);
  return {
    ...sentences,
    totals: { sentences: categories.reduce((sum, category) => sum + category.count, 0), titles: media.length },
  };
}

export async function readKanjiSentences(ds: DataSource, character: string): Promise<KanjiSentences | null> {
  const [row]: Array<{ data: KanjiSentences }> = await ds.query(
    'SELECT data FROM "KanjiStoredSentences" WHERE character = $1',
    [character],
  );
  return row?.data ?? null;
}

export async function storeKanjiSentences(ds: DataSource, character: string): Promise<KanjiSentences> {
  const data = await buildKanjiSentences(character);
  await ds.query(
    `INSERT INTO "KanjiStoredSentences" (character, data, computed_at) VALUES ($1, $2::jsonb, now())
     ON CONFLICT (character) DO UPDATE SET data = excluded.data, computed_at = excluded.computed_at`,
    [character, JSON.stringify(data)],
  );
  return data;
}

/** Concurrent first visits to one kanji share one build. */
const building = new Map<string, Promise<KanjiSentences>>();

/** What a visit answers: the stored row, or else the row built now and stored; null for a character that is not in
 * the kanji dictionary, so the table only ever holds kanji pages. */
export async function servedKanjiSentences(ds: DataSource, character: string): Promise<KanjiSentences | null> {
  const stored = await readKanjiSentences(ds, character);
  if (stored) return stored;
  const known: unknown[] = await ds.query('SELECT 1 FROM dict.kanji WHERE character = $1', [character]);
  if (known.length === 0) return null;
  let pending = building.get(character);
  if (!pending) {
    pending = storeKanjiSentences(ds, character).finally(() => building.delete(character));
    building.set(character, pending);
  }
  return pending;
}

/** The kanji the nightly pass covers: every jōyō and JLPT kanji (the kanji index), and any other kanji already
 * stored because someone opened its page. */
export async function kanjiToRefresh(ds: DataSource): Promise<string[]> {
  const rows: Array<{ character: string }> = await ds.query(
    `SELECT k.character FROM dict.kanji k
      WHERE (k.grade BETWEEN 1 AND 8 AND k.grade <> 7)
         OR EXISTS (SELECT 1 FROM dict.kanji_jlpt j WHERE j.character = k.character)
     UNION
     SELECT character FROM "KanjiStoredSentences"
     ORDER BY 1`,
  );
  return rows.map((row) => row.character);
}

/** Pause between kanji in a full pass, so it never holds Elasticsearch away from searches for long. */
const PASS_PAUSE_MS = 100;

/** Rebuild every kanji's row, one at a time. A kanji that fails keeps its old row and is counted. */
export async function refreshAllKanjiSentences(
  ds: DataSource,
  { pauseMs = PASS_PAUSE_MS }: { pauseMs?: number } = {},
): Promise<{ refreshed: number; failed: number }> {
  let refreshed = 0;
  let failed = 0;
  for (const [index, character] of (await kanjiToRefresh(ds)).entries()) {
    if (index > 0 && pauseMs > 0) await new Promise((resolve) => setTimeout(resolve, pauseMs));
    try {
      await storeKanjiSentences(ds, character);
      refreshed++;
    } catch (error) {
      failed++;
      logger.warn({ err: error, character }, 'Could not refresh a kanji page’s sentences');
    }
  }
  return { refreshed, failed };
}
