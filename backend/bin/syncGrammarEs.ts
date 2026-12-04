import '@config/boot';
import { AppDataSource } from '@config/database';
import { client, INDEX_NAME } from '@config/elasticsearch';
import { logger } from '@config/log';
import { runWithDatabase } from './lib/runWithDatabase';

const BATCH_SIZE = 1000;

/**
 * Backfill `grammarPoints` onto existing Elasticsearch documents from `grammar.segment_match` without running a full
 * reindex. Safe to re-run: puts the `grammarPoints` keyword mapping if missing and writes each active segment's
 * current searchable grammar slugs in chunks of 1,000.
 *
 *   npm run grammar:sync-es --workspace backend
 */
async function main(): Promise<void> {
  await AppDataSource.initialize();
  const startedAt = Date.now();

  await client.indices.putMapping({
    index: INDEX_NAME,
    properties: {
      grammarPoints: { type: 'keyword' },
    },
  });

  let lastId = 0;
  let updated = 0;
  let failed = 0;

  for (;;) {
    const rows: Array<{ segment_id: number; points: string[] }> = await AppDataSource.query(
      `select m.segment_id, array_agg(distinct m.point order by m.point) as points
         from grammar.segment_match m
         join grammar.point p on p.slug = m.point
        where m.segment_id > $1
          and (p.search = true or exists (
            select 1 from grammar.point alias where alias.search = true and alias.search_as = m.point
          ))
        group by m.segment_id
        order by m.segment_id
        limit $2`,
      [lastId, BATCH_SIZE],
    );
    if (rows.length === 0) break;

    const operations = rows.flatMap((row) => [
      { update: { _index: INDEX_NAME, _id: String(row.segment_id) } },
      { doc: { grammarPoints: row.points } },
    ]);

    const response = await client.bulk({ operations });
    if (response.errors) {
      for (const item of response.items) {
        const err = item.update?.error;
        if (err && err.type !== 'document_missing_exception') {
          failed += 1;
        } else {
          updated += 1;
        }
      }
    } else {
      updated += rows.length;
    }

    lastId = rows[rows.length - 1]?.segment_id ?? lastId;
    if (updated % 50_000 < BATCH_SIZE) {
      logger.info({ updated, failed, lastId }, 'grammar:sync-es progress');
    }
  }

  logger.info({ updated, failed, seconds: Math.round((Date.now() - startedAt) / 1000) }, 'grammar:sync-es complete');
  if (failed > 0) {
    process.exitCode = 1;
  }
}

runWithDatabase('grammar-sync-es', main);
