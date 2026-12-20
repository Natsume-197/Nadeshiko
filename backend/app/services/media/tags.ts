import type { DataSource } from 'typeorm';
import { logger } from '@config/log';
import { ExternalSourceType } from '@app/models/MediaExternalId';

/**
 * Spoiler-free descriptive tags (`Media.tags`), fetched in batches from AniList (`rank >= 60`,
 * `!isMediaSpoiler && !isGeneralSpoiler`) for anime and Audnexus subgenres for audiobooks.
 * Safe to rerun; `data:sync` runs it before `media_similarity`.
 */

const TIMEOUT_MS = 8_000;
const ANILIST_BATCH_SIZE = 50;
const ANILIST_PAUSE_MS = 2_500;
const AUDNEXUS_PAUSE_MS = 250;
export const MIN_ANILIST_TAG_RANK = 60;
export const MAX_TAGS_PER_MEDIA = 12;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export interface AniListTagInput {
  name?: string | null;
  rank?: number | null;
  isMediaSpoiler?: boolean | null;
  isGeneralSpoiler?: boolean | null;
}

export function selectAniListTags(raw: readonly AniListTagInput[] | null | undefined): string[] {
  if (!raw || raw.length === 0) return [];
  const filtered = raw
    .filter(
      (tag) =>
        tag.name &&
        tag.name.trim().length > 0 &&
        !tag.isMediaSpoiler &&
        !tag.isGeneralSpoiler &&
        (tag.rank ?? 0) >= MIN_ANILIST_TAG_RANK,
    )
    .sort((a, b) => (b.rank ?? 0) - (a.rank ?? 0));

  const seen = new Set<string>();
  const out: string[] = [];
  for (const tag of filtered) {
    const name = tag.name?.trim();
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(name);
    if (out.length >= MAX_TAGS_PER_MEDIA) break;
  }
  return out;
}

async function getJson(url: string, init?: RequestInit): Promise<unknown> {
  try {
    const response = await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
    return response.ok ? await response.json() : null;
  } catch (error) {
    logger.warn({ err: error, url }, 'Tag lookup failed');
    return null;
  }
}

interface AniListMetadata {
  tags: string[];
  score: number | null;
  popularity: number | null;
}

async function fromAniList(ids: number[]): Promise<Map<number, AniListMetadata>> {
  const body = (await getJson('https://graphql.anilist.co', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({
      query: `query ($ids: [Int]) { Page(perPage: ${ANILIST_BATCH_SIZE}) { media(id_in: $ids, type: ANIME) { id averageScore popularity tags { name rank isMediaSpoiler isGeneralSpoiler } } } }`,
      variables: { ids },
    }),
  })) as {
    data?: {
      Page?: {
        media?: Array<{
          id?: number;
          averageScore?: number | null;
          popularity?: number | null;
          tags?: AniListTagInput[] | null;
        }>;
      };
    };
  } | null;

  const found = new Map<number, AniListMetadata>();
  for (const media of body?.data?.Page?.media ?? []) {
    if (typeof media.id !== 'number') continue;
    const tags = selectAniListTags(media.tags);
    const score = typeof media.averageScore === 'number' ? media.averageScore : null;
    const popularity = typeof media.popularity === 'number' ? media.popularity : null;
    if (tags.length > 0 || score !== null || popularity !== null) {
      found.set(media.id, { tags, score, popularity });
    }
  }
  return found;
}

async function fromAudnexus(asin: string): Promise<string[]> {
  for (const region of ['jp', 'us']) {
    const body = (await getJson(`https://api.audnex.us/books/${encodeURIComponent(asin)}?region=${region}`)) as {
      genres?: Array<{ name?: string | null; type?: string | null }> | null;
    } | null;
    const names = (body?.genres ?? []).map((g) => g.name?.trim()).filter((name): name is string => Boolean(name));
    if (names.length > 0) {
      return Array.from(new Set(names)).slice(0, MAX_TAGS_PER_MEDIA);
    }
  }
  return [];
}

interface PendingTagRow {
  media_id: number;
  source: ExternalSourceType;
  external_id: string;
}

export async function hasMissingTags(ds: DataSource): Promise<boolean> {
  const [row]: Array<{ found: boolean }> = await ds.query(
    `SELECT EXISTS (
       SELECT 1
         FROM "Media" m
         JOIN "MediaExternalId" e ON e.media_id = m.id
        WHERE (e.source = $1 AND (cardinality(m.tags) = 0 OR (m.anilist_score IS NULL AND m.anilist_popularity IS NULL)))
           OR (e.source = $2 AND cardinality(m.tags) = 0)
     ) AS found`,
    [ExternalSourceType.ANILIST, ExternalSourceType.ASIN],
  );
  return row?.found === true;
}

export async function fillMissingTags(
  ds: DataSource,
  options: { dryRun?: boolean } = {},
): Promise<{ checked: number; filled: number }> {
  const rows = await ds.query<PendingTagRow[]>(
    `SELECT m.id AS media_id, e.source, e.external_id
       FROM "Media" m
       JOIN "MediaExternalId" e ON e.media_id = m.id
      WHERE (e.source = $1 AND (cardinality(m.tags) = 0 OR (m.anilist_score IS NULL AND m.anilist_popularity IS NULL)))
         OR (e.source = $2 AND cardinality(m.tags) = 0)
      ORDER BY m.id ASC`,
    [ExternalSourceType.ANILIST, ExternalSourceType.ASIN],
  );

  if (rows.length === 0) return { checked: 0, filled: 0 };

  const anilistByExternalId = new Map<number, number[]>();
  const audnexusRows: Array<{ mediaId: number; asin: string }> = [];

  for (const row of rows) {
    if (row.source === ExternalSourceType.ANILIST) {
      const id = Number(row.external_id);
      if (!Number.isInteger(id) || id <= 0) continue;
      const list = anilistByExternalId.get(id) ?? [];
      list.push(row.media_id);
      anilistByExternalId.set(id, list);
    } else if (row.source === ExternalSourceType.ASIN) {
      audnexusRows.push({ mediaId: row.media_id, asin: row.external_id });
    }
  }

  const resolved = new Map<number, AniListMetadata>();

  const anilistIds = Array.from(anilistByExternalId.keys());
  for (let i = 0; i < anilistIds.length; i += ANILIST_BATCH_SIZE) {
    if (i > 0) await sleep(ANILIST_PAUSE_MS);
    const batch = anilistIds.slice(i, i + ANILIST_BATCH_SIZE);
    const map = await fromAniList(batch);
    for (const [extId, meta] of map) {
      for (const mediaId of anilistByExternalId.get(extId) ?? []) {
        resolved.set(mediaId, meta);
      }
    }
  }

  for (let i = 0; i < audnexusRows.length; i++) {
    const entry = audnexusRows[i];
    if (!entry || resolved.has(entry.mediaId)) continue;
    if (i > 0) await sleep(AUDNEXUS_PAUSE_MS);
    const tags = await fromAudnexus(entry.asin);
    if (tags.length > 0) resolved.set(entry.mediaId, { tags, score: null, popularity: null });
  }

  if (!options.dryRun) {
    for (const [mediaId, meta] of resolved) {
      await ds.query(
        `UPDATE "Media"
            SET tags = CASE WHEN cardinality($1::text[]) > 0 THEN $1::text[] ELSE tags END,
                anilist_score = COALESCE($2::int, anilist_score),
                anilist_popularity = COALESCE($3::int, anilist_popularity)
          WHERE id = $4`,
        [meta.tags, meta.score, meta.popularity, mediaId],
      );
    }
  }

  logger.info(
    { checked: rows.length, filled: resolved.size, dryRun: Boolean(options.dryRun) },
    'Filled missing media tags and AniList metrics',
  );

  return { checked: rows.length, filled: resolved.size };
}
