/** Backfills `Media.description` (synopsis) from AniList (`description(asHtml: false)`) for anime and from TMDB
 * (`overview`, when `TMDB_API_KEY` is configured) for J-dramas/movies. Only fills rows where `description IS NULL`,
 * safe to rerun, and dry-run by default unless `--write` is passed.
 *
 *   node --env-file-if-exists=.env --import tsx scripts/backfill-media-descriptions.ts            # dry run
 *   node --env-file-if-exists=.env --import tsx scripts/backfill-media-descriptions.ts --write    # update rows
 */

import '@config/boot';
import { Pool } from 'pg';
import { config } from '@config/config';
import { logger } from '@config/log';

const ANILIST_BATCH_SIZE = 50;
const ANILIST_PAUSE_MS = 2_500;
const TMDB_PAUSE_MS = 250;

function cleanDescription(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/?[^>]+>/g, '')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#0?39;/g, "'")
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]+\n/g, '\n')
    .trim();
  return cleaned.length > 0 ? cleaned : null;
}

interface AniListPage {
  data?: { Page?: { media?: Array<{ id?: number | null; description?: string | null }> | null } | null };
}

async function fetchAniListDescriptions(anilistIds: number[]): Promise<Map<number, string>> {
  const response = await fetch('https://graphql.anilist.co', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({
      query: `query ($ids: [Int]) { Page(perPage: ${ANILIST_BATCH_SIZE}) { media(id_in: $ids, type: ANIME) { id description(asHtml: false) } } }`,
      variables: { ids: anilistIds },
    }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(`AniList answered ${response.status}`);

  const result = new Map<number, string>();
  for (const media of ((await response.json()) as AniListPage).data?.Page?.media ?? []) {
    const desc = cleanDescription(media.description);
    if (typeof media.id === 'number' && desc) {
      result.set(media.id, desc);
    }
  }
  return result;
}

async function fetchTmdbOverview(tmdbId: string, airingFormat: string | null, apiKey: string): Promise<string | null> {
  const kind = airingFormat === 'MOVIE' ? 'movie' : 'tv';
  const url = `https://api.themoviedb.org/3/${kind}/${encodeURIComponent(tmdbId)}?api_key=${encodeURIComponent(apiKey)}&language=en-US`;
  const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  if (!response.ok) return null;
  const data = (await response.json()) as { overview?: string | null };
  return cleanDescription(data.overview);
}

async function fetchAudnexusSummary(asin: string): Promise<string | null> {
  for (const region of ['jp', 'us']) {
    const url = `https://api.audnex.us/books/${encodeURIComponent(asin)}?region=${region}`;
    const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    if (!response.ok) continue;
    const data = (await response.json()) as { summary?: string | null; description?: string | null };
    const desc = cleanDescription(data.summary ?? data.description);
    if (desc) return desc;
  }
  return null;
}

async function fetchWikipediaSummary(title: string): Promise<string | null> {
  if (!title.trim()) return null;
  const url = `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title.trim().replace(/\s+/g, '_'))}`;
  const response = await fetch(url, {
    headers: { 'user-agent': 'NadeshikoBackfill/1.0 (https://nadeshiko.co)' },
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) return null;
  const data = (await response.json()) as { type?: string; extract?: string | null };
  if (data.type === 'disambiguation') return null;
  return cleanDescription(data.extract);
}

async function fetchTvmazeSummary(title: string): Promise<string | null> {
  if (!title.trim()) return null;
  const url = `https://api.tvmaze.com/singlesearch/shows?q=${encodeURIComponent(title.trim())}`;
  const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  if (!response.ok) return null;
  const data = (await response.json()) as { summary?: string | null };
  return cleanDescription(data.summary);
}

async function main(): Promise<void> {
  const write = process.argv.includes('--write');

  const pool = new Pool({
    host: config.POSTGRES_HOST,
    port: config.POSTGRES_PORT,
    user: config.POSTGRES_USER,
    password: config.POSTGRES_PASSWORD,
    database: config.POSTGRES_DB,
  });

  try {
    // 1. AniList backfill
    const { rows: anilistPending } = await pool.query<{ media_id: number; anilist_id: string }>(
      `SELECT m.id AS media_id, e.external_id AS anilist_id
         FROM "Media" m
         JOIN "MediaExternalId" e ON e.media_id = m.id AND e.source = 'ANILIST'
        WHERE (m.description IS NULL OR m.description = '')
          AND e.external_id ~ '^[0-9]+$'
        ORDER BY m.id`,
    );
    logger.info(
      `AniList: ${anilistPending.length} media missing description${write ? '' : ' (dry run, nothing will be written)'}`,
    );

    let anilistUpdated = 0;
    for (let offset = 0; offset < anilistPending.length; offset += ANILIST_BATCH_SIZE) {
      const batch = anilistPending.slice(offset, offset + ANILIST_BATCH_SIZE);
      const descByAniList = await fetchAniListDescriptions(batch.map((r) => Number(r.anilist_id)));

      for (const row of batch) {
        const desc = descByAniList.get(Number(row.anilist_id));
        if (!desc) continue;
        if (write) {
          await pool.query(
            `UPDATE "Media" SET description = $1 WHERE id = $2 AND (description IS NULL OR description = '')`,
            [desc, row.media_id],
          );
        }
        anilistUpdated++;
      }

      if (offset + ANILIST_BATCH_SIZE < anilistPending.length) {
        await new Promise((r) => setTimeout(r, ANILIST_PAUSE_MS));
      }
    }
    logger.info(`AniList: ${anilistUpdated} descriptions ${write ? 'written' : 'found (dry run)'}`);

    // 2. Audible (ASIN) via Audnexus (no API key needed)
    const { rows: asinPending } = await pool.query<{ media_id: number; asin: string }>(
      `SELECT m.id AS media_id, e.external_id AS asin
         FROM "Media" m
         JOIN "MediaExternalId" e ON e.media_id = m.id AND e.source = 'ASIN'
        WHERE (m.description IS NULL OR m.description = '')
        ORDER BY m.id`,
    );
    if (asinPending.length > 0) {
      logger.info(`Audible/ASIN: ${asinPending.length} media missing description`);
      let asinUpdated = 0;
      for (const row of asinPending) {
        const desc = await fetchAudnexusSummary(row.asin);
        if (desc) {
          if (write) {
            await pool.query(
              `UPDATE "Media" SET description = $1 WHERE id = $2 AND (description IS NULL OR description = '')`,
              [desc, row.media_id],
            );
          }
          asinUpdated++;
        }
        await new Promise((r) => setTimeout(r, TMDB_PAUSE_MS));
      }
      logger.info(`Audible/ASIN: ${asinUpdated} descriptions ${write ? 'written' : 'found (dry run)'}`);
    }

    // 3. TMDB (when TMDB_API_KEY is set) or TVmaze / Wikipedia fallback for remaining titles
    const tmdbKey = process.env.TMDB_API_KEY?.trim();
    const { rows: remaining } = await pool.query<{
      media_id: number;
      tmdb_id: string | null;
      airing_format: string | null;
      name_en: string | null;
      name_romaji: string | null;
    }>(
      `SELECT m.id AS media_id,
              e.external_id AS tmdb_id,
              m.airing_format,
              m.english_name AS name_en,
              m.romaji_name AS name_romaji
         FROM "Media" m
         LEFT JOIN "MediaExternalId" e ON e.media_id = m.id AND e.source = 'TMDB'
        WHERE (m.description IS NULL OR m.description = '')
        ORDER BY m.id`,
    );
    if (remaining.length > 0) {
      logger.info(
        `Remaining (${tmdbKey ? 'TMDB + fallback' : 'TVmaze / Wikipedia fallback'}): ${remaining.length} media`,
      );
      let fallbackUpdated = 0;
      for (const row of remaining) {
        let desc: string | null = null;
        if (tmdbKey && row.tmdb_id) {
          desc = await fetchTmdbOverview(row.tmdb_id, row.airing_format, tmdbKey);
        }
        if (!desc && row.name_en) {
          desc = (await fetchTvmazeSummary(row.name_en)) ?? (await fetchWikipediaSummary(row.name_en));
        }
        if (!desc && row.name_romaji) {
          desc = (await fetchTvmazeSummary(row.name_romaji)) ?? (await fetchWikipediaSummary(row.name_romaji));
        }
        if (desc) {
          if (write) {
            await pool.query(
              `UPDATE "Media" SET description = $1 WHERE id = $2 AND (description IS NULL OR description = '')`,
              [desc, row.media_id],
            );
          }
          fallbackUpdated++;
        }
        await new Promise((r) => setTimeout(r, TMDB_PAUSE_MS));
      }
      logger.info(`Remaining: ${fallbackUpdated} descriptions ${write ? 'written' : 'found (dry run)'}`);
    }
  } finally {
    await pool.end();
  }
}

void main();
