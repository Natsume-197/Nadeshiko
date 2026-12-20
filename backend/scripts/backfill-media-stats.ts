/** Backfills precomputed content stats (`character_count`, `word_count`, `unique_word_count`,
 * `avg_sentence_length`, `avg_difficulty`, `difficulty_score`, `chars_per_minute`, `speech_speed`)
 * on `"Media"` from Elasticsearch + Postgres.
 * Safe to rerun at any time; dry-run unless `--write` is passed.
 *
 *   node --env-file-if-exists=.env --import tsx scripts/backfill-media-stats.ts            # dry run
 *   node --env-file-if-exists=.env --import tsx scripts/backfill-media-stats.ts --write    # update rows
 */

import '@config/boot';
import { Pool } from 'pg';
import { config } from '@config/config';
import { client, INDEX_NAME } from '@config/elasticsearch';
import { logger } from '@config/log';
import { SegmentDocument } from '@app/services/search/SegmentDocument';

const BATCH_SIZE = 60;
const MIN_CORPUS_FOR_LIVE_CALIBRATION = 50;

/** Reference median/scale from the 409-title staging corpus, used when scoring small local/seed DBs. */
const REF_CALIBRATION = {
  diffTail: { median: 3696.35, scale: 129.8 },
  lex: { median: 6.6724, scale: 0.8423 },
  syn: { median: 19.0406, scale: 4.4461 },
  gram: { median: 0.0261, scale: 0.0115 },
} as const;

function robustStats(values: readonly number[], fallback: { median: number; scale: number }) {
  if (values.length < MIN_CORPUS_FOR_LIVE_CALIBRATION) return fallback;
  const sorted = [...values].sort((a, b) => a - b);
  const n = sorted.length;
  const mid = Math.floor(n / 2);
  const median = n % 2 === 0 ? ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2 : (sorted[mid] ?? 0);
  const q1 = sorted[Math.floor(n / 4)] ?? median;
  const q3 = sorted[Math.floor((3 * n) / 4)] ?? median;
  const scale = Math.max(q3 - q1, 1e-6) / 1.349;
  return { median, scale };
}

interface EsMediaDifficultyBucket {
  key: number;
  doc_count: number;
  diff_pcts?: { values?: Record<string, number | null> };
  len_pcts?: { values?: Record<string, number | null> };
  long_sents?: { doc_count: number };
  n2n1_sents?: { doc_count: number };
}

async function computeDifficultyScores(pool: Pool, write: boolean): Promise<number> {
  const { rows: grammarRows } = await pool.query<{ slug: string }>(
    `SELECT slug FROM grammar.point WHERE level IN (1, 2)`,
  );
  const n2n1Slugs = grammarRows.map((r) => r.slug);

  const esRes = await client.search({
    index: INDEX_NAME,
    size: 0,
    aggs: {
      by_media: {
        terms: { field: 'mediaId', size: 2000 },
        aggs: {
          diff_pcts: { percentiles: { field: 'difficulty', percents: [75, 90] } },
          len_pcts: { percentiles: { field: 'characterCount', percents: [75] } },
          long_sents: { filter: { range: { characterCount: { gte: 25 } } } },
          ...(n2n1Slugs.length > 0 ? { n2n1_sents: { filter: { terms: { grammarPoints: n2n1Slugs } } } } : {}),
        },
      },
    },
  });

  const byMedia = (esRes.aggregations?.by_media as { buckets?: EsMediaDifficultyBucket[] } | undefined)?.buckets ?? [];
  const bucketMap = new Map<number, EsMediaDifficultyBucket>(byMedia.map((b) => [Number(b.key), b]));

  const { rows: mediaRows } = await pool.query<{
    id: number;
    word_count: number | null;
    unique_word_count: number | null;
    avg_sentence_length: number | null;
    avg_difficulty: number | null;
  }>(`SELECT id, word_count, unique_word_count, avg_sentence_length, avg_difficulty FROM "Media" ORDER BY id`);

  const features: Array<{
    id: number;
    diffTail: number;
    lex: number;
    syn: number;
    gram: number;
  }> = [];

  for (const row of mediaRows) {
    const bucket = bucketMap.get(row.id);
    if (!bucket || bucket.doc_count < 20 || !row.word_count || !row.unique_word_count) continue;
    const p75Diff = bucket.diff_pcts?.values?.['75.0'] ?? row.avg_difficulty ?? 3000;
    const p90Diff = bucket.diff_pcts?.values?.['90.0'] ?? p75Diff;
    const p75Len = bucket.len_pcts?.values?.['75.0'] ?? row.avg_sentence_length ?? 15;
    const longRatio = (bucket.long_sents?.doc_count ?? 0) / bucket.doc_count;
    const n2n1Ratio = (bucket.n2n1_sents?.doc_count ?? 0) / bucket.doc_count;
    features.push({
      id: row.id,
      diffTail: 0.5 * p75Diff + 0.5 * p90Diff,
      lex: row.unique_word_count / row.word_count ** 0.65,
      syn: 0.5 * p75Len + 0.5 * (longRatio * 100),
      gram: n2n1Ratio,
    });
  }

  if (features.length === 0) return 0;

  const calDiff = robustStats(
    features.map((f) => f.diffTail),
    REF_CALIBRATION.diffTail,
  );
  const calLex = robustStats(
    features.map((f) => f.lex),
    REF_CALIBRATION.lex,
  );
  const calSyn = robustStats(
    features.map((f) => f.syn),
    REF_CALIBRATION.syn,
  );
  const calGram = robustStats(
    features.map((f) => f.gram),
    REF_CALIBRATION.gram,
  );

  for (const f of features) {
    const zDiff = (f.diffTail - calDiff.median) / calDiff.scale;
    const zLex = (f.lex - calLex.median) / calLex.scale;
    const zSyn = (f.syn - calSyn.median) / calSyn.scale;
    const zGram = (f.gram - calGram.median) / calGram.scale;
    // v2 weights: 30% difficulty tail, 35% N2/N1 grammar, 30% syntax length, 5% lexical richness
    const raw = 0.3 * zDiff + 0.05 * zLex + 0.3 * zSyn + 0.35 * zGram;
    const score = Math.round((1 + 9 / (1 + Math.exp(-raw * 0.85))) * 10) / 10;
    if (write) {
      await pool.query('UPDATE "Media" SET difficulty_score = $1 WHERE id = $2', [score, f.id]);
    }
  }

  return features.length;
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
    const { rows: mediaRows } = await pool.query<{ id: number }>(`SELECT id FROM "Media" ORDER BY id`);
    logger.info(`Computing stats for ${mediaRows.length} media${write ? '' : ' (dry run)'}`);

    let updated = 0;
    for (let i = 0; i < mediaRows.length; i += BATCH_SIZE) {
      const ids = mediaRows.slice(i, i + BATCH_SIZE).map((r) => r.id);
      const statsMap = await SegmentDocument.mediaComprehensionStats(ids, [], []);

      for (const [mediaId, stats] of statsMap.entries()) {
        if (stats.totalRated === 0 && stats.characterCount === 0) continue;
        if (write) {
          await pool.query(
            `UPDATE "Media"
                SET character_count = $1,
                    word_count = $2,
                    unique_word_count = $3,
                    avg_sentence_length = $4,
                    avg_difficulty = $5
              WHERE id = $6`,
            [
              stats.characterCount,
              stats.wordCount,
              stats.uniqueWordCount,
              stats.avgSentenceLength,
              stats.avgDifficulty,
              mediaId,
            ],
          );
        }
        updated++;
      }
    }

    const scored = await computeDifficultyScores(pool, write);

    if (write) {
      await pool.query(`
        WITH rates AS (
          SELECT
            id,
            category,
            (character_count::double precision / (dialogue_duration_ms::double precision / 60000.0)) AS cpm
          FROM "Media"
          WHERE character_count > 0
            AND dialogue_duration_ms > 0
        ),
        ranked AS (
          SELECT
            id,
            ROUND(cpm)::int AS cpm_int,
            CASE
              WHEN COUNT(*) OVER (PARTITION BY category) = 1 THEN 5
              ELSE LEAST(10, GREATEST(1, ROUND(PERCENT_RANK() OVER (PARTITION BY category ORDER BY cpm) * 9)::int + 1))
            END AS speed_score
          FROM rates
        )
        UPDATE "Media" m
           SET chars_per_minute = r.cpm_int,
               speech_speed = r.speed_score
          FROM ranked r
         WHERE m.id = r.id
      `);

      await pool.query(`
        WITH ep_dur AS (
          SELECT
            media_id,
            COALESCE(SUM(length_seconds), 0)::bigint * 1000 AS total_ms
          FROM "Episode"
          WHERE length_seconds > 0
          GROUP BY media_id
        )
        UPDATE "Media" m
           SET duration_ms = NULLIF(COALESCE(NULLIF(e.total_ms, 0), m.dialogue_duration_ms, 0), 0)
          FROM ep_dur e
         WHERE m.id = e.media_id
      `);

      await pool.query(`
        UPDATE "Media"
           SET duration_ms = dialogue_duration_ms
         WHERE duration_ms IS NULL
           AND dialogue_duration_ms > 0
      `);
    }

    logger.info(
      `Media stats: ${updated} titles ${write ? 'updated' : 'computed (dry run)'}, ${scored} difficulty scores`,
    );
  } finally {
    await pool.end();
  }
}

void main();
