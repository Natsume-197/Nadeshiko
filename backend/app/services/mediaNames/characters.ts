import type { DataSource } from 'typeorm';
import { ExternalSourceType } from '@app/models/MediaExternalId';
import { logger } from '@config/log';
import type { CatalogueCharacter } from './readings';

/**
 * The characters of a title's AniList entry, kept in `MediaNameBuild` so a title is looked at again without asking for
 * them, and so its names stay while AniList does not answer.
 */

const ANILIST_URL = 'https://graphql.anilist.co';
const TIMEOUT_MS = 15_000;
const TITLES_PER_REQUEST = 50;
/** Main and supporting characters first; past these pages are people with one line. */
const PAGES = 3;
/** AniList allows 30 requests a minute while degraded. */
const PAUSE_MS = 2_500;
/** An airing title gains characters. */
const FRESH_FOR = '7 days';

const QUERY = `query ($ids: [Int], $page: Int) { Page(perPage: ${TITLES_PER_REQUEST}) { media(id_in: $ids, type: ANIME) {
  id characters(sort: ROLE, page: $page, perPage: 25) { pageInfo { hasNextPage } nodes { name { native first last } } } } } }`;

interface CharactersPage {
  id: number;
  characters: {
    pageInfo: { hasNextPage: boolean };
    nodes: Array<{ name: { native?: string | null; first?: string | null; last?: string | null } | null } | null>;
  } | null;
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function fetchPage(ids: readonly number[], page: number): Promise<CharactersPage[]> {
  const response = await fetch(ANILIST_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ query: QUERY, variables: { ids, page } }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`AniList answered ${response.status}`);
  const body = (await response.json()) as { data?: { Page?: { media?: CharactersPage[] } } };
  return body.data?.Page?.media ?? [];
}

/** By AniList id. A title that AniList could not be asked about is missing, not empty. */
export async function fetchCharacters(
  ids: readonly number[],
  pauseMs = PAUSE_MS,
): Promise<Map<number, CatalogueCharacter[]>> {
  const found = new Map<number, CatalogueCharacter[]>();
  let asked = 0;
  for (let start = 0; start < ids.length; start += TITLES_PER_REQUEST) {
    let batch = ids.slice(start, start + TITLES_PER_REQUEST);
    const characters = new Map<number, CatalogueCharacter[]>(batch.map((id) => [id, []]));
    try {
      for (let page = 1; page <= PAGES && batch.length > 0; page++) {
        if (asked++ > 0) await pause(pauseMs);
        const titles = await fetchPage(batch, page);
        for (const { id, characters: one } of titles) {
          for (const node of one?.nodes ?? []) {
            const name = node?.name;
            if (!name?.native) continue;
            characters.get(id)?.push({ native: name.native, first: name.first ?? null, last: name.last ?? null });
          }
        }
        batch = titles.filter((title) => title.characters?.pageInfo.hasNextPage).map(({ id }) => id);
      }
      for (const [id, list] of characters) found.set(id, list);
    } catch (error) {
      logger.warn({ err: error, titles: characters.size }, 'Could not read title characters from AniList');
    }
  }
  return found;
}

/** Ask AniList for the characters of these titles that are missing or old. The rest, and any it fails for, stay. */
export async function refreshCharacters(dataSource: DataSource, mediaIds: readonly number[]): Promise<void> {
  const due: Array<{ media_id: number; external_id: string }> = await dataSource.query(
    `SELECT e.media_id, e.external_id FROM "MediaExternalId" e
       LEFT JOIN "MediaNameBuild" b ON b.media_id = e.media_id
      WHERE e.source::text = $2 AND e.media_id = ANY($1::int[]) AND e.external_id ~ '^[0-9]+$'
        AND (b.characters IS NULL OR b.characters_at < now() - $3::interval)`,
    [mediaIds, ExternalSourceType.ANILIST, FRESH_FOR],
  );
  if (due.length === 0) return;
  const found = await fetchCharacters([...new Set(due.map((row) => Number(row.external_id)))]);
  const rows = due.flatMap((row) => {
    const characters = found.get(Number(row.external_id));
    return characters ? [{ media_id: row.media_id, characters }] : [];
  });
  await dataSource.query(
    `INSERT INTO "MediaNameBuild" (media_id, characters, characters_at)
     SELECT media_id, characters, now() FROM jsonb_to_recordset($1::jsonb) AS t(media_id int, characters jsonb)
     ON CONFLICT (media_id) DO UPDATE SET characters = excluded.characters, characters_at = excluded.characters_at`,
    [JSON.stringify(rows)],
  );
}
