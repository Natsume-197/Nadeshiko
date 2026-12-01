import { ExternalSourceType } from '@app/models/MediaExternalId';
import { Cache, createCacheNamespace } from '@lib/cache';

interface AniListMediaResponse {
  data?: {
    Media?: {
      id?: number | null;
      idMal?: number | null;
      title?: { english?: string | null; romaji?: string | null };
      coverImage?: { extraLarge?: string | null };
      siteUrl?: string | null;
      episodes?: number | null;
      status?: string | null;
    } | null;
  };
}

interface AniListCrossIdPageResponse {
  data?: {
    Page?: {
      media?: Array<{
        id?: number | null;
        idMal?: number | null;
      } | null> | null;
    } | null;
  };
}

export interface AniListMediaMetadata {
  anilistId: string | null;
  malId: string | null;
  title: string;
  coverUrl: string;
  siteUrl: string;
  /** Episodes AniList lists for the entry; null while it airs with no announced count. */
  totalEpisodes: number | null;
  /** True once AniList marks the entry FINISHED, so `totalEpisodes` is final. */
  finished: boolean;
}

export type AnimeCrossIdSource = ExternalSourceType.ANILIST | ExternalSourceType.MAL;

const ANILIST_MEDIA_URL = /^https?:\/\/(?:www\.)?anilist\.co\/anime\/(\d+)(?:\/[^?#]*)?(?:[?#].*)?$/i;
const ANILIST_COVER_URL = /^https:\/\/s4\.anilist\.co\/file\/anilistcdn\/media\/anime\/cover\//;

const ANIME_ID_MAP_CACHE = createCacheNamespace('anilist-mal-id-map', 10_000);
const POSITIVE_ID_MAP_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const NEGATIVE_ID_MAP_TTL_MS = 60 * 60 * 1000;
const CROSS_ID_BATCH_SIZE = 50;

function positiveIdString(value: unknown): string | null {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? String(value) : null;
}

function cacheCrossIdPair(anilistId: string, malId: string): void {
  Cache.set(ANIME_ID_MAP_CACHE, `${ExternalSourceType.ANILIST}:${anilistId}`, malId, POSITIVE_ID_MAP_TTL_MS);
  Cache.set(ANIME_ID_MAP_CACHE, `${ExternalSourceType.MAL}:${malId}`, anilistId, POSITIVE_ID_MAP_TTL_MS);
}

/** Clear the in-memory AniList <-> MAL id cache. Intended for tests. */
export function clearAnimeCrossIdCache(): void {
  Cache.deleteWhere(ANIME_ID_MAP_CACHE, () => true);
}

/** AniList metadata is optional presentation data; callers retain the URL-derived title and no cover when the
 * service fails. */
export async function getAniListMediaMetadata(sourceUrl: string): Promise<AniListMediaMetadata | null> {
  const id = ANILIST_MEDIA_URL.exec(sourceUrl)?.[1];
  if (!id) return null;
  return queryAniListMedia('id', Number(id));
}

/** The same metadata for a MyAnimeList anime id, read from AniList's `idMal` mapping. */
export async function getAniListMediaMetadataByMalId(malId: string): Promise<AniListMediaMetadata | null> {
  if (!/^\d+$/.test(malId)) return null;
  return queryAniListMedia('idMal', Number(malId));
}

async function queryAniListMedia(key: 'id' | 'idMal', value: number): Promise<AniListMediaMetadata | null> {
  try {
    const response = await fetch('https://graphql.anilist.co', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({
        query: `query ($value: Int!) { Media(${key}: $value, type: ANIME) { id idMal title { english romaji } coverImage { extraLarge } siteUrl episodes status } }`,
        variables: { value },
      }),
      signal: AbortSignal.timeout(4_000),
    });
    if (!response.ok) return null;

    const media = ((await response.json()) as AniListMediaResponse).data?.Media;
    const title = media?.title?.english || media?.title?.romaji;
    const coverUrl = media?.coverImage?.extraLarge;
    const siteUrl = media?.siteUrl;
    if (!title || !coverUrl || !siteUrl || !ANILIST_COVER_URL.test(coverUrl)) return null;
    const anilistId = positiveIdString(media?.id);
    const malId = positiveIdString(media?.idMal);
    if (anilistId && malId) cacheCrossIdPair(anilistId, malId);
    const totalEpisodes = typeof media?.episodes === 'number' && media.episodes > 0 ? media.episodes : null;
    return { anilistId, malId, title, coverUrl, siteUrl, totalEpisodes, finished: media?.status === 'FINISHED' };
  } catch {
    return null;
  }
}

/**
 * Resolve AniList <-> MyAnimeList anime ids in batches using AniList's GraphQL API, backed by an in-memory cache.
 * Returns a map from each input id (in `fromSource`) to its counterpart id in the other source.
 * Never throws: a failed lookup omits unresolved ids so callers fall back to same-source matching.
 */
export async function resolveAnimeCrossIds(
  fromSource: AnimeCrossIdSource,
  ids: readonly string[],
): Promise<Map<string, string>> {
  const result = new Map<string, string>();
  const uncached: string[] = [];
  const seen = new Set<string>();

  for (const rawId of ids) {
    if (!/^\d+$/.test(rawId) || seen.has(rawId)) continue;
    seen.add(rawId);

    const cached = Cache.get<string>(ANIME_ID_MAP_CACHE, `${fromSource}:${rawId}`);
    if (cached !== null) {
      if (cached) result.set(rawId, cached);
      continue;
    }
    uncached.push(rawId);
  }

  if (uncached.length === 0) return result;

  const filterArg = fromSource === ExternalSourceType.ANILIST ? 'id_in' : 'idMal_in';
  const query = `query ($ids: [Int!]) { Page(perPage: ${CROSS_ID_BATCH_SIZE}) { media(${filterArg}: $ids, type: ANIME) { id idMal } } }`;

  for (let i = 0; i < uncached.length; i += CROSS_ID_BATCH_SIZE) {
    const batch = uncached.slice(i, i + CROSS_ID_BATCH_SIZE);
    try {
      const response = await fetch('https://graphql.anilist.co', {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ query, variables: { ids: batch.map(Number) } }),
        signal: AbortSignal.timeout(4_000),
      });
      if (!response.ok) continue;

      const mediaList = ((await response.json()) as AniListCrossIdPageResponse).data?.Page?.media ?? [];
      const matchedInBatch = new Set<string>();

      for (const item of mediaList) {
        const anilistId = positiveIdString(item?.id);
        const malId = positiveIdString(item?.idMal);
        if (!anilistId || !malId) continue;

        cacheCrossIdPair(anilistId, malId);
        const inputId = fromSource === ExternalSourceType.ANILIST ? anilistId : malId;
        const targetId = fromSource === ExternalSourceType.ANILIST ? malId : anilistId;
        if (seen.has(inputId)) {
          result.set(inputId, targetId);
          matchedInBatch.add(inputId);
        }
      }

      for (const id of batch) {
        if (!matchedInBatch.has(id)) {
          Cache.set(ANIME_ID_MAP_CACHE, `${fromSource}:${id}`, '', NEGATIVE_ID_MAP_TTL_MS);
        }
      }
    } catch {
      // Fail open without negative-caching so transient network errors can recover on the next call.
    }
  }

  return result;
}
