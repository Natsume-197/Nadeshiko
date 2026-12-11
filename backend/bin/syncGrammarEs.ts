import '@config/boot';
import { parseArgs } from 'node:util';
import type { estypes } from '@elastic/elasticsearch';
import { AppDataSource } from '@config/database';
import { client, INDEX_NAME } from '@config/elasticsearch';
import { logger } from '@config/log';
import { runWithDatabase } from './lib/runWithDatabase';

import { Segment } from '@app/models';
import { In } from 'typeorm';
import { loadSegmentGrammarMatches } from '@app/services/search/segmentDocument/grammarLookup';
import { extractGrammarWordKeys } from '@app/services/search/segmentDocument/grammarWords';
import { loadWordAttributionLookup } from '@app/services/search/segmentDocument/wordAttributionLookup';

const BATCH_SIZE = 1000;

const { values } = parseArgs({
  options: { 'changed-since': { type: 'string' } },
});

/**
 * Bring `grammarPoints` and host-bound `grammarWordKeys` on the Elasticsearch documents in line with `grammar.segment_match` without a full reindex.
 * Run it after `grammar:tag`, which only writes Postgres. Safe to re-run:
 *
 * 1. Puts both keyword mappings if missing. Run this before enabling word-bound grammar filters on existing data.
 * 2. Writes every segment's current searchable points, in chunks of 1,000.
 * 3. Clears the field on documents that still carry points but no longer match any -- a rule that was tightened, or a
 *    point that stopped searching. Step 2 alone only ever adds, so without this a re-tag would leave those segments
 *    answering a grammar filter they no longer fit.
 *
 * With `--changed-since <iso>`, only updates/clears the segments recorded in `"SegmentTokenChange"` since `<iso>`.
 *
 *   npm run grammar:sync-es --workspace backend [-- --changed-since <iso>]
 */
async function main(): Promise<void> {
  await AppDataSource.initialize();
  const startedAt = Date.now();

  await client.indices.putMapping({
    index: INDEX_NAME,
    properties: {
      grammarPoints: { type: 'keyword' },
      grammarWordKeys: { type: 'keyword' },
    },
  });

  const changedSinceRaw = values['changed-since'];
  if (changedSinceRaw) {
    const since = new Date(changedSinceRaw);
    if (Number.isNaN(since.getTime())) {
      throw new Error(`--changed-since expects an ISO timestamp, got: ${changedSinceRaw}`);
    }
    const result = await syncChangedSegments(since);
    logger.info(
      { mode: 'changed-since', ...result, seconds: Math.round((Date.now() - startedAt) / 1000) },
      'grammar:sync-es complete',
    );
    if (result.failed > 0) process.exitCode = 1;
    return;
  }

  const written = await writeCurrentPoints();
  const cleared = await clearStalePoints();

  logger.info(
    { mode: 'full', ...written, ...cleared, seconds: Math.round((Date.now() - startedAt) / 1000) },
    'grammar:sync-es complete',
  );
  if (written.failed + cleared.clearFailed > 0) {
    process.exitCode = 1;
  }
}

async function syncChangedSegments(since: Date): Promise<{ updated: number; cleared: number; failed: number }> {
  const lookup = await loadWordAttributionLookup();
  let lastId = 0;
  let updated = 0;
  let cleared = 0;
  let failed = 0;

  for (;;) {
    const dirty: Array<{ segment_id: number }> = await AppDataSource.query(
      `select segment_id from "SegmentTokenChange"
        where changed_at >= $1 and segment_id > $2
        order by segment_id
        limit $3`,
      [since, lastId, BATCH_SIZE],
    );
    if (dirty.length === 0) break;

    const ids = dirty.map((row) => row.segment_id);
    const [segments, matches, pointRows] = await Promise.all([
      Segment.find({ where: { id: In(ids) }, select: { id: true, tokens: true } }),
      loadSegmentGrammarMatches(ids),
      AppDataSource.query(
        `select m.segment_id, array_agg(distinct m.point order by m.point) as points
           from grammar.segment_match m
           join grammar.point p on p.slug = m.point
          where m.segment_id = any($1) and p.search
          group by m.segment_id`,
        [ids],
      ) as Promise<Array<{ segment_id: number; points: string[] }>>,
    ]);
    const tokenMap = new Map(segments.map((segment) => [segment.id, segment.tokens ?? []]));
    const pointMap = new Map(pointRows.map((row) => [Number(row.segment_id), row.points]));

    const operations = ids.flatMap((id) => {
      const pts = pointMap.get(id) ?? [];
      const keys = pts.length > 0 ? extractGrammarWordKeys(tokenMap.get(id) ?? [], matches.get(id) ?? [], lookup) : [];
      return [
        { update: { _index: INDEX_NAME, _id: String(id) } },
        { doc: { grammarPoints: pts, grammarWordKeys: keys } },
      ];
    });
    const response = await client.bulk({ operations });
    const batchFailed = bulkFailures(response);
    failed += batchFailed;
    const withPoints = pointMap.size;
    updated += Math.max(0, withPoints - batchFailed);
    cleared += ids.length - withPoints;

    lastId = ids[ids.length - 1] ?? lastId;
  }
  return { updated, cleared, failed };
}

/** Count a bulk response's failures, not counting documents that are not in the index (unserved segments). */
function bulkFailures(response: estypes.BulkResponse): number {
  if (!response.errors) return 0;
  return response.items.filter((item) => {
    const err = item.update?.error;
    return err && err.type !== 'document_missing_exception';
  }).length;
}

async function writeCurrentPoints(): Promise<{ updated: number; failed: number }> {
  const lookup = await loadWordAttributionLookup();
  let lastId = 0;
  let updated = 0;
  let failed = 0;

  for (;;) {
    const rows: Array<{ segment_id: number; points: string[] }> = await AppDataSource.query(
      `select m.segment_id, array_agg(distinct m.point order by m.point) as points
         from grammar.segment_match m
         join grammar.point p on p.slug = m.point
        where m.segment_id > $1 and p.search
        group by m.segment_id
        order by m.segment_id
        limit $2`,
      [lastId, BATCH_SIZE],
    );
    if (rows.length === 0) break;

    const ids = rows.map((row) => row.segment_id);
    const [segments, matches] = await Promise.all([
      Segment.find({ where: { id: In(ids) }, select: { id: true, tokens: true } }),
      loadSegmentGrammarMatches(ids),
    ]);
    const tokenMap = new Map(segments.map((segment) => [segment.id, segment.tokens ?? []]));
    const response = await client.bulk({
      operations: rows.flatMap((row) => [
        { update: { _index: INDEX_NAME, _id: String(row.segment_id) } },
        {
          doc: {
            grammarPoints: row.points,
            grammarWordKeys: extractGrammarWordKeys(
              tokenMap.get(row.segment_id) ?? [],
              matches.get(row.segment_id) ?? [],
              lookup,
            ),
          },
        },
      ]),
    });
    const batchFailed = bulkFailures(response);
    failed += batchFailed;
    updated += rows.length - batchFailed;

    lastId = rows[rows.length - 1]?.segment_id ?? lastId;
    if (updated % 50_000 < BATCH_SIZE) {
      logger.info({ updated, failed, lastId }, 'grammar:sync-es progress');
    }
  }
  return { updated, failed };
}

async function clearStalePoints(): Promise<{ cleared: number; clearFailed: number }> {
  let cleared = 0;
  let clearFailed = 0;
  const pit = await client.openPointInTime({ index: INDEX_NAME, keep_alive: '2m' });
  let pitId = pit.id;
  let searchAfter: estypes.SortResults | undefined;

  try {
    for (;;) {
      const page = await client.search({
        pit: { id: pitId, keep_alive: '2m' },
        size: BATCH_SIZE,
        _source: false,
        query: { exists: { field: 'grammarPoints' } },
        sort: [{ _shard_doc: 'asc' }],
        ...(searchAfter ? { search_after: searchAfter } : {}),
      });
      pitId = page.pit_id ?? pitId;
      const hits = page.hits.hits;
      if (hits.length === 0) break;
      searchAfter = hits[hits.length - 1]?.sort;

      const ids = hits.map((hit) => Number(hit._id));
      const matching: Array<{ segment_id: number }> = await AppDataSource.query(
        `select distinct m.segment_id
           from grammar.segment_match m
           join grammar.point p on p.slug = m.point
          where m.segment_id = any($1) and p.search`,
        [ids],
      );
      const stillMatching = new Set(matching.map((row) => Number(row.segment_id)));
      const stale = ids.filter((id) => !stillMatching.has(id));
      if (stale.length === 0) continue;

      const response = await client.bulk({
        operations: stale.flatMap((id) => [
          { update: { _index: INDEX_NAME, _id: String(id) } },
          { doc: { grammarPoints: [], grammarWordKeys: [] } },
        ]),
      });
      const batchFailed = bulkFailures(response);
      clearFailed += batchFailed;
      cleared += stale.length - batchFailed;
    }
  } finally {
    await client.closePointInTime({ id: pitId }).catch(() => undefined);
  }
  return { cleared, clearFailed };
}

runWithDatabase('grammar-sync-es', main);
