import type { DataSource } from 'typeorm';
import { config } from '@config/config';
import { logger } from '@config/log';
import { ExternalSourceType } from '@app/models/MediaExternalId';

/**
 * A title's synopsis (`Media.description`), read from the catalogue entry its own external ids point to: AniList for
 * anime, Audnexus for audiobooks, TMDB (with `TMDB_API_KEY`) and TVmaze for dramas and films. Never looked up by
 * name, so a title gets its own synopsis or none. Filled when a title is created and by `data:sync` for the rest.
 */

const TIMEOUT_MS = 8_000;
const ANILIST_BATCH_SIZE = 50;
/** AniList allows 30 requests a minute while degraded; the others answer one title per request. */
const ANILIST_PAUSE_MS = 2_500;
const PAUSE_MS = 250;

export type SynopsisIds = Partial<Record<ExternalSourceType, string>>;

function sources(): ExternalSourceType[] {
  return [
    ExternalSourceType.ANILIST,
    ExternalSourceType.ASIN,
    ...(config.TMDB_API_KEY ? [ExternalSourceType.TMDB] : []),
    ExternalSourceType.IMDB,
    ExternalSourceType.TVDB,
  ];
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Plain text: catalogues answer with HTML (`<br>`, `<i>`) and entities. */
export function cleanSynopsis(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>\s*<p>/gi, '\n\n')
    .replace(/<\/?[^>]+>/g, '')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return cleaned || null;
}

async function getJson(url: string, init?: RequestInit): Promise<unknown> {
  try {
    const response = await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
    return response.ok ? await response.json() : null;
  } catch (error) {
    logger.warn({ err: error, url: url.replace(/api_key=[^&]+/, 'api_key=…') }, 'Synopsis lookup failed');
    return null;
  }
}

async function fromAniList(ids: number[]): Promise<Map<number, string>> {
  const body = (await getJson('https://graphql.anilist.co', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({
      query: `query ($ids: [Int]) { Page(perPage: ${ANILIST_BATCH_SIZE}) { media(id_in: $ids, type: ANIME) { id description(asHtml: false) } } }`,
      variables: { ids },
    }),
  })) as { data?: { Page?: { media?: Array<{ id?: number; description?: string | null }> } } } | null;

  const found = new Map<number, string>();
  for (const media of body?.data?.Page?.media ?? []) {
    const synopsis = cleanSynopsis(media.description);
    if (typeof media.id === 'number' && synopsis) found.set(media.id, synopsis);
  }
  return found;
}

async function fromAudnexus(asin: string): Promise<string | null> {
  for (const region of ['jp', 'us']) {
    const body = (await getJson(`https://api.audnex.us/books/${encodeURIComponent(asin)}?region=${region}`)) as {
      summary?: string | null;
      description?: string | null;
    } | null;
    const synopsis = cleanSynopsis(body?.summary ?? body?.description);
    if (synopsis) return synopsis;
  }
  return null;
}

/** Ingest stores a drama's TMDB id as is and a film's as `movie:<id>`. */
async function fromTmdb(id: string): Promise<string | null> {
  const [kind, tmdbId] = id.startsWith('movie:') ? ['movie', id.slice(6)] : ['tv', id];
  const url = `https://api.themoviedb.org/3/${kind}/${encodeURIComponent(tmdbId)}?api_key=${encodeURIComponent(config.TMDB_API_KEY)}&language=en-US`;
  const body = (await getJson(url)) as { overview?: string | null } | null;
  return cleanSynopsis(body?.overview);
}

async function fromTvmaze(key: 'imdb' | 'thetvdb', id: string): Promise<string | null> {
  const body = (await getJson(`https://api.tvmaze.com/lookup/shows?${key}=${encodeURIComponent(id)}`)) as {
    summary?: string | null;
  } | null;
  return cleanSynopsis(body?.summary);
}

async function fromOwnIds(ids: SynopsisIds): Promise<string | null> {
  if (ids.ASIN) {
    const synopsis = await fromAudnexus(ids.ASIN);
    if (synopsis) return synopsis;
  }
  if (ids.TMDB && config.TMDB_API_KEY) {
    const synopsis = await fromTmdb(ids.TMDB);
    if (synopsis) return synopsis;
  }
  if (ids.IMDB) {
    const synopsis = await fromTvmaze('imdb', ids.IMDB);
    if (synopsis) return synopsis;
  }
  if (ids.TVDB) return fromTvmaze('thetvdb', ids.TVDB);
  return null;
}

function aniListId(ids: SynopsisIds): number | null {
  const id = Number(ids.ANILIST);
  return Number.isInteger(id) && id > 0 ? id : null;
}

/** One title's synopsis, from its ids. Null when no catalogue has one or none answers. */
export async function findSynopsis(ids: SynopsisIds): Promise<string | null> {
  const anilist = aniListId(ids);
  const synopsis = anilist ? (await fromAniList([anilist])).get(anilist) : undefined;
  return synopsis ?? fromOwnIds(ids);
}

const MISSING = `(m.description IS NULL OR m.description = '') AND e.source::text = ANY($1)`;

/** True while some title has no synopsis but an id a catalogue could answer for. */
export async function hasMissingSynopses(ds: DataSource): Promise<boolean> {
  const [row]: Array<{ found: boolean }> = await ds.query(
    `SELECT EXISTS (SELECT 1 FROM "Media" m JOIN "MediaExternalId" e ON e.media_id = m.id WHERE ${MISSING}) AS found`,
    [sources()],
  );
  return row?.found === true;
}

/**
 * Give every title without a synopsis (or only `mediaIds`) the one its ids point to. Lookups that fail are logged and
 * skipped, never thrown, so a catalogue outage leaves those titles for the next run. Returns what was written, by
 * media id.
 */
export async function fillMissingSynopses(
  ds: DataSource,
  { mediaIds, dryRun = false }: { mediaIds?: number[]; dryRun?: boolean } = {},
): Promise<Map<number, string>> {
  const pending: Array<{ id: number; ids: SynopsisIds }> = await ds.query(
    `SELECT m.id, jsonb_object_agg(e.source, e.external_id) AS ids
       FROM "Media" m
       JOIN "MediaExternalId" e ON e.media_id = m.id
      WHERE ${MISSING} AND ($2::int[] IS NULL OR m.id = ANY($2))
      GROUP BY m.id
      ORDER BY m.id`,
    [sources(), mediaIds ?? null],
  );

  const anilistIds = pending.map((title) => aniListId(title.ids)).filter((id): id is number => id !== null);
  const byAniList = new Map<number, string>();
  for (let offset = 0; offset < anilistIds.length; offset += ANILIST_BATCH_SIZE) {
    if (offset > 0) await sleep(ANILIST_PAUSE_MS);
    for (const [id, synopsis] of await fromAniList(anilistIds.slice(offset, offset + ANILIST_BATCH_SIZE))) {
      byAniList.set(id, synopsis);
    }
  }

  const filled = new Map<number, string>();
  for (const [index, title] of pending.entries()) {
    let synopsis = byAniList.get(Number(title.ids.ANILIST)) ?? null;
    if (!synopsis) {
      if (index > 0) await sleep(PAUSE_MS);
      synopsis = await fromOwnIds(title.ids);
    }
    if (!synopsis) continue;
    if (!dryRun) {
      await ds.query(
        `UPDATE "Media" SET description = $1 WHERE id = $2 AND (description IS NULL OR description = '')`,
        [synopsis, title.id],
      );
    }
    filled.set(title.id, synopsis);
  }

  logger.info({ missing: pending.length, filled: filled.size, dryRun }, 'Filled missing synopses');
  return filled;
}
