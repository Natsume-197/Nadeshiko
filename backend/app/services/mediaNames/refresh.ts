import { isDeepStrictEqual } from 'node:util';
import type { DataSource, EntityManager } from 'typeorm';
import { CategoryType } from '@app/models/Media';
import { type SlimToken, SegmentStatus } from '@app/models/Segment';
import { logger } from '@config/log';
import { applyNames, undoNames } from './apply';
import { refreshCharacters } from './characters';
import { findNames, lookupsFor, NAME_RULES_VERSION, readTitle } from './deduce';
import { loadNameDictionary } from './dictionary';
import type { CatalogueCharacter } from './readings';
import { loadTitleNames, saveFoundNames } from './store';

/**
 * Looks for a title's names again and brings all its sentences to the result, so a name that a later episode makes
 * clear is corrected in the earlier ones too. It writes only the sentences that change, and starts from what the
 * parser said (`SlimToken.raw`), so running it twice changes nothing.
 *
 * Runs after a title gets sentences (`mediaNamesQueue.ts`), nightly for titles that changed, and for every title in
 * `data:sync` when the rules or the parser change.
 */

/** Namespace for the per-title advisory lock, so two refreshes of one title never interleave. */
const ADVISORY_LOCK_NAMESPACE = 0x6e616d65; // "name"
const WRITE_BATCH = 1_000;
/** Pause between titles in a full pass, so it never holds the database away from searches for long. */
const PASS_PAUSE_MS = 100;

interface SentenceRow {
  id: number;
  content: string;
  english: string;
  spanish: string;
  tokens: SlimToken[];
}

/** Returns the ids of the sentences whose words changed; the search index and their grammar need them. */
export async function refreshMediaNames(dataSource: DataSource, mediaId: number): Promise<number[]> {
  await refreshCharacters(dataSource, [mediaId]);
  return dataSource.transaction(async (db) => {
    await db.query('SELECT pg_advisory_xact_lock($1, $2)', [ADVISORY_LOCK_NAMESPACE, mediaId]);
    const [title]: Array<{ category: string; characters: CatalogueCharacter[] | null; now: Date }> = await db.query(
      `SELECT m.category, b.characters, now() AS now FROM "Media" m
         LEFT JOIN "MediaNameBuild" b ON b.media_id = m.id WHERE m.id = $1`,
      [mediaId],
    );
    if (!title) return [];
    const rows: SentenceRow[] = await db.query(
      `SELECT id, content, content_english AS english, content_spanish AS spanish, tokens FROM "Segment"
        WHERE media_id = $1 AND tokens IS NOT NULL AND status <> $2::segment_status ORDER BY id`,
      [mediaId, SegmentStatus.DELETED],
    );
    const sentences = rows.map((row) => ({ ...row, tokens: undoNames(row.tokens) }));
    const input = {
      sentences,
      characters: title.characters ?? [],
      translatedByPeople: title.category === CategoryType.ANIME || title.category === CategoryType.JDRAMA,
    };
    const spellings = readTitle(sentences);
    const lookups = lookupsFor(spellings, input.characters);
    const dictionary = await loadNameDictionary(dataSource, lookups.spellings, lookups.englishWords);
    await saveFoundNames(db, mediaId, findNames(input, spellings, dictionary));

    const names = (await loadTitleNames(db, [mediaId]))(mediaId);
    const changed = rows.flatMap((row, i) => {
      const tokens = applyNames(sentences[i]?.tokens ?? [], names, row);
      return isDeepStrictEqual(tokens, row.tokens) ? [] : [{ ...row, tokens }];
    });
    for (let start = 0; start < changed.length; start += WRITE_BATCH) {
      await writeTokens(db, changed.slice(start, start + WRITE_BATCH));
    }
    await db.query(
      `INSERT INTO "MediaNameBuild" (media_id, rules_version, built_at) VALUES ($1, $2, $3)
       ON CONFLICT (media_id) DO UPDATE SET rules_version = excluded.rules_version, built_at = excluded.built_at`,
      [mediaId, NAME_RULES_VERSION, title.now],
    );
    if (changed.length > 0) logger.info({ mediaId, names: names.size, changed: changed.length }, 'Title names applied');
    return changed.map((row) => row.id);
  });
}

/** Only where the sentence still says what was read, and noted in `SegmentTokenChange` for `data:sync`. */
async function writeTokens(db: EntityManager, rows: readonly SentenceRow[]): Promise<void> {
  await db.query(
    `WITH updated AS (
       UPDATE "Segment" AS s SET tokens = t.tokens
         FROM unnest($1::int[], $2::text[], $3::jsonb[]) AS t(id, content, tokens)
        WHERE s.id = t.id AND s.content = t.content
       RETURNING s.id
     )
     INSERT INTO "SegmentTokenChange" (segment_id, changed_at) SELECT id, now() FROM updated
     ON CONFLICT (segment_id) DO UPDATE SET changed_at = excluded.changed_at`,
    [rows.map((row) => row.id), rows.map((row) => row.content), rows.map((row) => JSON.stringify(row.tokens))],
  );
}

/** Titles never looked at, or with older rules; `changed` adds those with sentences written since. */
export async function pendingMediaNames(
  dataSource: DataSource,
  { changed = false }: { changed?: boolean } = {},
): Promise<number[]> {
  const rows: Array<{ id: number }> = await dataSource.query(
    `SELECT m.id FROM "Media" m LEFT JOIN "MediaNameBuild" b ON b.media_id = m.id
      WHERE b.built_at IS NULL OR b.rules_version <> $1
         OR ($2 AND EXISTS (SELECT 1 FROM "Segment" s WHERE s.media_id = m.id AND greatest(s.created_at, s.updated_at) > b.built_at))
      ORDER BY m.id`,
    [NAME_RULES_VERSION, changed],
  );
  return rows.map((row) => Number(row.id));
}

/** Refresh several titles, one at a time. One that fails is logged and stays pending. */
export async function refreshAllMediaNames(
  dataSource: DataSource,
  mediaIds: readonly number[],
  { pauseMs = PASS_PAUSE_MS, onChanged }: { pauseMs?: number; onChanged?: (ids: number[]) => Promise<void> } = {},
): Promise<{ titles: number; sentences: number; failed: number }> {
  // All at once: AniList answers fifty titles per request.
  await refreshCharacters(dataSource, mediaIds);
  const result = { titles: 0, sentences: 0, failed: 0 };
  for (const [index, mediaId] of mediaIds.entries()) {
    if (index > 0 && pauseMs > 0) await new Promise((resolve) => setTimeout(resolve, pauseMs));
    try {
      const changed = await refreshMediaNames(dataSource, mediaId);
      if (changed.length > 0) await onChanged?.(changed);
      result.titles += 1;
      result.sentences += changed.length;
    } catch (error) {
      result.failed += 1;
      logger.warn({ err: error, mediaId }, 'Could not refresh the names of a title');
    }
  }
  return result;
}
