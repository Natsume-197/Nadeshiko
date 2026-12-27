import type { DataSource } from 'typeorm';
import type { Db } from '@app/services/study/db';
import { recomputeUserVocabulary } from '@app/services/vocabulary/repository';
import { mediaComprehension } from './titleComprehension';
import { titleCorpus } from './titleInsights';

/**
 * How much of each title a reader knows, by day, in `UserTitleProgress`. The `jobs` role counts it
 * (`app/workers/titleProgressQueue.ts`), so that whoever shows it only reads. It is counted for the readers who look at it,
 * when their words have changed or a day has gone by.
 */

/** Titles of one reader. Each takes from 4 ms to half a second to count, once its sentences are in memory. */
export const MAX_PROGRESS_TITLES = 20;

/** The sentences of a title change too, with a new episode or a better reading. */
const FRESH_MS = 24 * 60 * 60 * 1000;
const WEEK = 7;
/** After a while without looking, what has grown since then is not what has grown in a week. */
const ABOUT_A_WEEK = 10;

interface ProgressRow {
  media_id: number;
  /** Days since. */
  ago: number;
  words: number | null;
  unique_words: number | null;
  sentences: number | null;
  nearly: number | null;
  revision: number;
  computed_at: Date;
}

export interface TitleProgress {
  /** Percentages, and how much each has grown in a week, or since it is counted if that is less. */
  words: number;
  wordsUp: number | null;
  unique: number;
  uniqueUp: number | null;
  /** Of its sentences, the ones with no word they do not know, and the ones with only one. */
  sentences: number;
  nearly: number;
}

const grown = (now: number, before: number | null | undefined): number | null =>
  before == null ? null : Math.round((now - before) * 10) / 10;

/** What is stored of these titles, and which of them have to be counted: `missing` never were. */
export async function readTitleProgress(
  db: Db,
  userId: number,
  mediaIds: readonly number[],
  revision: number,
): Promise<{ titles: Map<number, TitleProgress>; stale: number[]; missing: number[] }> {
  const rows: ProgressRow[] =
    mediaIds.length === 0
      ? []
      : await db.query(
          `SELECT media_id, (now() AT TIME ZONE 'UTC')::date - day AS ago, words, unique_words, sentences, nearly,
                  revision, computed_at
             FROM "UserTitleProgress" WHERE user_id = $1 AND media_id = ANY($2::int[]) ORDER BY media_id, day`,
          [userId, mediaIds],
        );
  const titles = new Map<number, TitleProgress>();
  const [stale, missing]: [number[], number[]] = [[], []];
  for (const mediaId of mediaIds) {
    const days = rows.filter((row) => row.media_id === mediaId);
    const last = days.pop();
    if (!last) {
      missing.push(mediaId);
      continue;
    }
    if (last.revision !== revision || Date.now() - last.computed_at.getTime() > FRESH_MS) stale.push(mediaId);
    if (last.words === null || last.unique_words === null) continue;
    const lately = days.filter((row) => row.ago <= ABOUT_A_WEEK);
    const before = lately.findLast((row) => row.ago >= WEEK) ?? lately[0];
    titles.set(mediaId, {
      words: last.words,
      wordsUp: grown(last.words, before?.words),
      unique: last.unique_words,
      uniqueUp: grown(last.unique_words, before?.unique_words),
      sentences: last.sentences ?? 0,
      nearly: last.nearly ?? 0,
    });
  }
  return { titles, stale, missing };
}

/** Their words, read here and let go: this role has no use for the profiles that searches keep in memory. */
async function loadWords(db: DataSource, userId: number) {
  const [row]: Array<{ known_ids: number[]; ignored_ids: number[]; covered_ids: number[] | null; revision: number }> =
    await db.query('SELECT known_ids, ignored_ids, covered_ids, revision FROM "UserVocabulary" WHERE user_id = $1', [
      userId,
    ]);
  if (!row) return null;
  if (row.covered_ids) {
    const { known_ids: known, covered_ids: covered, ignored_ids: ignored, revision } = row;
    return { known: new Set([...known, ...covered]), ignored: new Set(ignored), revision };
  }
  const { knownIds, coveredIds, ignoredIds, revision } = await recomputeUserVocabulary(db, userId, { isSetUp: true });
  return { known: new Set([...knownIds, ...coveredIds]), ignored: new Set(ignoredIds), revision };
}

/** Counts these titles for a reader and stores them as today's. */
export async function refreshTitleProgress(db: DataSource, userId: number, mediaIds: readonly number[]): Promise<void> {
  const words = await loadWords(db, userId);
  if (!words) return;
  for (const mediaId of mediaIds.slice(0, MAX_PROGRESS_TITLES)) {
    const stats = mediaComprehension(await titleCorpus(mediaId), words.known, words.ignored);
    const counted = stats && stats.totalRated > 0 ? stats : null;
    await db.query(
      `INSERT INTO "UserTitleProgress" (user_id, media_id, day, words, unique_words, sentences, nearly, revision)
       SELECT $1, $2, (now() AT TIME ZONE 'UTC')::date, $3, $4, $5, $6, $7
        WHERE EXISTS (SELECT 1 FROM "Media" WHERE id = $2) AND EXISTS (SELECT 1 FROM "User" WHERE id = $1)
       ON CONFLICT (user_id, media_id, day) DO UPDATE SET
         words = EXCLUDED.words, unique_words = EXCLUDED.unique_words, sentences = EXCLUDED.sentences,
         nearly = EXCLUDED.nearly, revision = EXCLUDED.revision, computed_at = now()`,
      [
        userId,
        mediaId,
        counted?.knownWordPct ?? null,
        counted?.uniqueWordPct ?? null,
        counted?.knownSentencePct ?? null,
        counted?.i1SentencePct ?? null,
        words.revision,
      ],
    );
  }
  // Of each title, a week and the day before it. Of the ones that nobody looks at any more, nothing.
  await db.query(
    `DELETE FROM "UserTitleProgress" old
      WHERE user_id = $1 AND (
        day < (SELECT max(day) FROM "UserTitleProgress" kept
                WHERE kept.user_id = $1 AND kept.media_id = old.media_id
                  AND kept.day <= (now() AT TIME ZONE 'UTC')::date - ${WEEK})
        OR NOT EXISTS (SELECT 1 FROM "UserTitleProgress" kept
                        WHERE kept.user_id = $1 AND kept.media_id = old.media_id
                          AND kept.day > (now() AT TIME ZONE 'UTC')::date - 60))`,
    [userId],
  );
}
