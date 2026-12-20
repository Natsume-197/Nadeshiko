import type { DataSource } from 'typeorm';
import { logger } from '@config/log';
import { getMediaCoverUrl } from '@lib/utils/storage';
import type { CategoryType } from '@app/models/Media';
import type { SegmentStorage } from '@app/models/Segment';
import { type MediaWork, type SimilarityReason, buildIdf, normalizeGenre, normalizeStudio, similarity } from './scorer';
import { rebuildMediaSimilarity } from './rebuild';

export interface SimilarMediaItem {
  publicId: string;
  slug: string;
  nameEn: string;
  nameRomaji: string;
  nameJa: string;
  category: CategoryType;
  airingFormat: string;
  seasonYear: number;
  segmentCount: number;
  episodeCount: number;
  studio: string | null;
  genres: string[];
  coverUrl: string;
  score: number;
  reason: SimilarityReason;
}

interface SimilarMediaRow {
  id?: number;
  public_id: string;
  slug: string;
  english_name: string;
  romaji_name: string;
  japanese_name: string;
  category: CategoryType;
  airing_format: string;
  season_year: number;
  num_segments: number;
  episode_count: number;
  studio: string | null;
  genres: string[] | null;
  tags?: string[] | null;
  avg_difficulty?: number | null;
  storage: SegmentStorage;
  storage_base_path: string | null;
  score?: number;
  reason?: SimilarityReason;
}

let backgroundRebuild: Promise<void> | null = null;
let lastRebuildAttemptMs = 0;
const REBUILD_COOLDOWN_MS = 10 * 60 * 1000;

function toSimilarItem(row: SimilarMediaRow, score: number, reason: SimilarityReason): SimilarMediaItem {
  return {
    publicId: row.public_id,
    slug: row.slug,
    nameEn: row.english_name,
    nameRomaji: row.romaji_name,
    nameJa: row.japanese_name,
    category: row.category,
    airingFormat: row.airing_format,
    seasonYear: row.season_year,
    segmentCount: row.num_segments,
    episodeCount: row.episode_count,
    studio: row.studio,
    genres: row.genres ?? [],
    coverUrl:
      getMediaCoverUrl({
        storage: row.storage,
        storageBasePath: row.storage_base_path ?? '',
      }) ?? '',
    score,
    reason,
  };
}

function triggerBackgroundRebuild(ds: DataSource) {
  const now = Date.now();
  if (backgroundRebuild || now - lastRebuildAttemptMs < REBUILD_COOLDOWN_MS) return;
  lastRebuildAttemptMs = now;
  backgroundRebuild = rebuildMediaSimilarity(ds)
    .then(() => undefined)
    .catch((err) => {
      logger.warn({ err }, 'Background media similarity rebuild failed');
    })
    .finally(() => {
      backgroundRebuild = null;
    });
}

async function computeFallbackSimilar(ds: DataSource, seedMediaId: number, limit: number): Promise<SimilarMediaItem[]> {
  const rows = await ds.query<SimilarMediaRow[]>(
    `SELECT id, public_id, slug, english_name, romaji_name, japanese_name,
            category, airing_format, season_year, num_segments, episode_count,
            studio, genres, tags, avg_difficulty, storage, storage_base_path
       FROM "Media"
      WHERE num_segments > 0`,
  );
  const seedRow = rows.find((r) => r.id === seedMediaId);
  if (!seedRow || rows.length < 2) return [];

  const works: MediaWork[] = rows.map((r) => ({
    id: r.id ?? 0,
    category: r.category,
    genres: new Set((r.genres ?? []).map(normalizeGenre).filter(Boolean)),
    tags: new Set((r.tags ?? []).map(normalizeGenre).filter(Boolean)),
    studio: normalizeStudio(r.studio),
    avgDifficulty: r.avg_difficulty ?? null,
    engagedUserIds: new Set<number>(),
  }));
  const byId = new Map(rows.map((r) => [r.id ?? 0, r]));
  const seedWork = works.find((w) => w.id === seedMediaId);
  if (!seedWork) return [];

  const idf = buildIdf(works);
  const ctx = { idf, embeddingCos: null };
  const scored: Array<{ row: SimilarMediaRow; score: number; reason: SimilarityReason }> = [];
  for (const cand of works) {
    if (cand.id === seedMediaId) continue;
    const res = similarity(seedWork, cand, ctx);
    const candRow = byId.get(cand.id);
    if (!candRow || res.score <= 0) continue;
    scored.push({ row: candRow, score: res.score, reason: res.reason });
  }
  scored.sort((a, b) => b.score - a.score || (a.row.id ?? 0) - (b.row.id ?? 0));
  return scored.slice(0, limit).map((entry) => toSimilarItem(entry.row, entry.score, entry.reason));
}

export async function getSimilarMedia(ds: DataSource, seedMediaId: number, limit = 8): Promise<SimilarMediaItem[]> {
  const safeLimit = Math.max(1, Math.min(limit, 24));
  try {
    const rows = await ds.query<SimilarMediaRow[]>(
      `SELECT m.public_id, m.slug, m.english_name, m.romaji_name, m.japanese_name,
              m.category, m.airing_format, m.season_year, m.num_segments, m.episode_count,
              m.studio, m.genres, m.storage, m.storage_base_path,
              s.score, s.reason
         FROM "MediaSimilarity" s
         JOIN "Media" m ON m.id = s.candidate_media_id
        WHERE s.seed_media_id = $1 AND m.num_segments > 0
        ORDER BY s.rank ASC
        LIMIT $2`,
      [seedMediaId, safeLimit],
    );

    if (rows.length > 0) {
      return rows.map((row) => toSimilarItem(row, Number(row.score ?? 0), row.reason ?? 'similar_content'));
    }

    // Table exists but has no rows for this title yet: kick off an automatic rebuild if empty,
    // and return an immediate structured fallback so the UI is never blank.
    const [anyRow] = await ds.query<Array<{ found: boolean }>>(
      'SELECT EXISTS (SELECT 1 FROM "MediaSimilarity") AS found',
    );
    if (!anyRow?.found) {
      triggerBackgroundRebuild(ds);
    }
    return computeFallbackSimilar(ds, seedMediaId, safeLimit);
  } catch (err) {
    // Before migration runs (e.g. fresh local dev), degrade cleanly to in-memory structured similarity.
    logger.warn({ err }, 'MediaSimilarity table unavailable; serving in-memory fallback');
    return computeFallbackSimilar(ds, seedMediaId, safeLimit);
  }
}
