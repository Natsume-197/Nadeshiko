import type { Request, Response } from 'express';
import { WordFrequency } from '@app/models';
import type { CoverageUpdateResult } from '@app/models/WordFrequency';
import { notify } from '@app/services/notifications/notify';
import { AppDataSource } from '@config/database';
import { logger } from '@config/log';
import { Cache, createCacheNamespace } from '@lib/cache';
import { decodeKeysetCursor, encodeKeysetCursor, isKeysetInteger } from '@lib/cursor';
import type { GetStatsOverview, GetCoveredWords, TriggerCoveredWordsUpdate } from 'generated/routes/stats';

/** Each cache namespace is a fresh `Symbol`; export this one so tests and invalidation target the same namespace. */
export const STATS_CACHE = createCacheNamespace('stats');
const CACHE = STATS_CACHE;
const ONE_WEEK = 7 * 24 * 60 * 60 * 1000;

const TIERS = [1000, 2000, 5000, 10000, 20000, 50000, 100000];

export const getStatsOverview: GetStatsOverview = async (_params, respond) => {
  const body = await Cache.getOrCompute(CACHE, 'overview', ONE_WEEK, async () => {
    const tierColumns = [...TIERS, 999999999]
      .map(
        (t, i) =>
          `COUNT(*) FILTER (WHERE rank <= ${t})::int AS t${i}_total,
         COUNT(*) FILTER (WHERE rank <= ${t} AND match_count > 0)::int AS t${i}_covered`,
      )
      .join(',\n       ');

    const [wordStats, mediaAggregates] = await Promise.all([
      WordFrequency.query(
        `SELECT
          COUNT(*)::int AS total_words,
          MAX(updated_at) FILTER (WHERE match_count > 0) AS last_updated,
          ${tierColumns}
        FROM "WordFrequency"`,
      ),
      AppDataSource.query(
        `SELECT
          COUNT(*)::int AS media,
          SUM(episode_count)::int AS episodes,
          SUM(num_segments)::int AS segments,
          SUM(dialogue_duration_ms)::bigint AS dialogue_ms,
          SUM(en_human_count)::int AS en_human,
          SUM(en_machine_count)::int AS en_machine,
          SUM(es_human_count)::int AS es_human,
          SUM(es_machine_count)::int AS es_machine
        FROM "Media"`,
      ),
    ]);

    const ws = wordStats[0];
    const totalFrequencyWords = ws.total_words as number;
    // Keep only fixed tiers strictly below corpus size, then append one full-corpus tier; zero must not create a
    // validator-rejected tier.
    const allTiers =
      totalFrequencyWords > 0 ? [...TIERS.filter((tier) => tier < totalFrequencyWords), totalFrequencyWords] : TIERS;

    const tiers = allTiers.map((tier) => {
      const columnIndex = tier === totalFrequencyWords && totalFrequencyWords > 0 ? TIERS.length : TIERS.indexOf(tier);
      const total = Number(ws[`t${columnIndex}_total`] || 0);
      const covered = Number(ws[`t${columnIndex}_covered`] || 0);
      return {
        tier,
        covered,
        total,
        percentage: total > 0 ? Math.round((covered / total) * 1000) / 10 : 0,
      };
    });

    const lastUpdated = ws.last_updated ? new Date(ws.last_updated).toISOString() : null;
    const agg = mediaAggregates[0];
    const totalSegments = Number(agg.segments || 0);
    const dialogueHours = Math.round((Number(agg.dialogue_ms || 0) / 3_600_000) * 10) / 10;

    return {
      totalSegments,
      totalEpisodes: Number(agg.episodes || 0),
      totalMedia: Number(agg.media || 0),
      totalFrequencyWords,
      dialogueHours,
      tiers,
      lastUpdated,
      translations: {
        total: totalSegments,
        enHuman: Number(agg.en_human || 0),
        enMachine: Number(agg.en_machine || 0),
        esHuman: Number(agg.es_human || 0),
        esMachine: Number(agg.es_machine || 0),
      },
    };
  });

  return respond.with200().body(body);
};

export const getCoveredWords: GetCoveredWords = async ({ query }, respond) => {
  const tier = Number(query.tier);
  const minRank = Number(query.minRank ?? 0);
  const { filter, cursor, take } = query;

  const decodedRank = decodeKeysetCursor(cursor, isKeysetInteger) ?? 0;
  const startRank = Math.max(decodedRank, minRank);

  const conditions = ['rank <= $1', 'rank > $2'];
  if (filter === 'COVERED') conditions.push('match_count > 0');
  if (filter === 'UNCOVERED') conditions.push('match_count = 0');

  const tierStats = await Cache.getOrCompute(CACHE, `tier-stats-${minRank}-${tier}`, ONE_WEEK, async () => {
    const [statsRow] = await WordFrequency.query(
      `SELECT
        COUNT(*)::int AS total,
        COUNT(*) FILTER (WHERE match_count > 0)::int AS covered,
        COUNT(*) FILTER (WHERE match_count = 0)::int AS uncovered
      FROM "WordFrequency"
      WHERE rank <= $1 AND rank > $2`,
      [tier, minRank],
    );
    return {
      total: statsRow.total as number,
      covered: statsRow.covered as number,
      uncovered: statsRow.uncovered as number,
    };
  });

  const rows = (await WordFrequency.query(
    `SELECT rank, word, match_count
     FROM "WordFrequency"
     WHERE ${conditions.join(' AND ')}
     ORDER BY rank
     LIMIT $3`,
    [tier, startRank, take + 1],
  )) as { rank: number; word: string; match_count: number }[];

  const hasMore = rows.length > take;
  const words = (hasMore ? rows.slice(0, take) : rows).map((r) => ({
    rank: r.rank,
    word: r.word,
    matchCount: r.match_count,
  }));

  const lastRank = words[words.length - 1]?.rank;
  const nextCursor = hasMore && lastRank !== undefined ? encodeKeysetCursor(lastRank) : null;

  return respond.with200().body({
    words,
    pagination: { hasMore, cursor: nextCursor },
    tierStats,
  });
};

export const triggerCoveredWordsUpdate: TriggerCoveredWordsUpdate = async ({ body }, respond) => {
  const result = await WordFrequency.updateCoverage({
    maxRank: body?.maxRank ?? 999999,
    onlyUncovered: body?.onlyUncovered ?? false,
  });

  Cache.invalidate(CACHE);

  return respond.with200().body(result);
};

interface CoverageJobState {
  running: boolean;
  onlyUncovered: boolean;
  processed: number;
  total: number;
  newlyCovered: number;
  result: CoverageUpdateResult | null;
  error: string | null;
  startedAt: string | null;
  finishedAt: string | null;
}

const coverageJob: CoverageJobState = {
  running: false,
  onlyUncovered: false,
  processed: 0,
  total: 0,
  newlyCovered: 0,
  result: null,
  error: null,
  startedAt: null,
  finishedAt: null,
};

/**
 * Starts a full/incremental word coverage scan in the background and returns `202` immediately so the admin UI never
 * hits reverse-proxy / Cloudflare 504 timeouts. A second click while running returns the active job state instead of
 * spawning a duplicate scan.
 */
export function startCoveredWordsUpdate(req: Request, res: Response): void {
  if (coverageJob.running) {
    res.status(202).json(coverageJob);
    return;
  }

  const body = (req.body ?? {}) as { maxRank?: unknown; onlyUncovered?: unknown };
  const maxRank =
    typeof body.maxRank === 'number' && Number.isFinite(body.maxRank) && body.maxRank > 0
      ? Math.floor(body.maxRank)
      : 999999;
  const onlyUncovered = body.onlyUncovered === true;

  coverageJob.running = true;
  coverageJob.onlyUncovered = onlyUncovered;
  coverageJob.processed = 0;
  coverageJob.total = 0;
  coverageJob.newlyCovered = 0;
  coverageJob.result = null;
  coverageJob.error = null;
  coverageJob.startedAt = new Date().toISOString();
  coverageJob.finishedAt = null;

  const adminUser = req.user;

  void WordFrequency.updateCoverage({
    maxRank,
    onlyUncovered,
    onProgress: ({ processed, total, newlyCovered }) => {
      coverageJob.processed = processed;
      coverageJob.total = total;
      coverageJob.newlyCovered = newlyCovered;
    },
  })
    .then(async (result) => {
      Cache.invalidate(CACHE);
      coverageJob.result = result;
      coverageJob.processed = result.wordsChecked;
      coverageJob.total = result.wordsChecked;
      coverageJob.newlyCovered = result.newlyCovered;
      if (adminUser) {
        await notify(adminUser, 'admin-message', {
          title: 'Word coverage update complete',
          message: `Checked ${result.wordsChecked.toLocaleString()} words (+${result.newlyCovered.toLocaleString()} newly covered). Total coverage: ${result.totalCovered.toLocaleString()} (${result.percentage}%).`,
          linkUrl: '/stats',
          linkLabel: 'View stats',
        });
      }
    })
    .catch(async (err) => {
      logger.error({ err }, 'Background word coverage update failed');
      const message = err instanceof Error ? err.message : 'Word coverage update failed';
      coverageJob.error = message;
      if (adminUser) {
        await notify(adminUser, 'admin-message', {
          title: 'Word coverage update failed',
          message,
          linkUrl: '/stats',
          linkLabel: 'View stats',
        });
      }
    })
    .finally(() => {
      coverageJob.running = false;
      coverageJob.finishedAt = new Date().toISOString();
    });

  res.status(202).json(coverageJob);
}

export function getCoveredWordsUpdateStatus(_req: Request, res: Response): void {
  res.status(200).json(coverageJob);
}
