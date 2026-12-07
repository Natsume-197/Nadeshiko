/** Backfills precomputed content stats (`character_count`, `word_count`, `unique_word_count`,
 * `avg_sentence_length`, `avg_difficulty`) on `"Media"` from Elasticsearch in a single aggregation pass per batch.
 * Safe to rerun at any time; dry-run unless `--write` is passed.
 *
 *   node --env-file-if-exists=.env --import tsx scripts/backfill-media-stats.ts            # dry run
 *   node --env-file-if-exists=.env --import tsx scripts/backfill-media-stats.ts --write    # update rows
 */

import '@config/boot';
import { Pool } from 'pg';
import { config } from '@config/config';
import { logger } from '@config/log';
import { SegmentDocument } from '@app/services/search/SegmentDocument';

const BATCH_SIZE = 60;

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

    logger.info(`Media stats: ${updated} titles ${write ? 'updated' : 'computed (dry run)'}`);
  } finally {
    await pool.end();
  }
}

void main();
