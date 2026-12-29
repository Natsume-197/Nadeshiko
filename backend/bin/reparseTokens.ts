import '@config/boot';
import { logger } from '@config/log';
import { AppDataSource } from '@config/database';
import type { SlimToken } from '@app/models/Segment';
import { applyNames } from '@app/services/mediaNames/apply';
import { loadTitleNames } from '@app/services/mediaNames/store';
import { segmentParser } from '@app/services/parser';
import { formatEta, runPipelined, SentenceParseCache } from '@app/services/parser/reparsePipeline';
import { runWithDatabase } from './lib/runWithDatabase';

/**
 * Re-tokenizes the corpus in ordered, durable pages with the parser `SEGMENT_PARSER` selects.
 *
 * Uses a bounded 3-stage pipeline (reader -> concurrent Sudachi/combine parser -> strictly ordered PK writer), a
 * bounded pure-function cache for repeated short subtitle lines, and diff-only Postgres updates that leave unchanged
 * `tokens` TOAST pointers untouched while recording changed segment IDs in `"SegmentTokenChange"` so downstream
 * `grammar` and `segment_index` syncs only reprocess the rows whose tokens actually changed.
 *
 * `--stale` skips rows the active parser already wrote (same `parser_version`), so a revision bump reparses only what
 * is left and can be stopped and rerun at will.
 */
const PAGE_SIZE = Math.max(1, Number(process.env.REPARSE_PAGE_SIZE ?? 1000) || 1000);
const PREFETCH = Math.max(1, Number(process.env.REPARSE_PREFETCH ?? 2) || 2);

/** `REPARSE_TARGET_RATE` paces requests so a full reparse does not starve the Sudachi sidecar; sleeping only for the
 * unused page budget avoids slowing pages already delayed. */
const TARGET_RATE = Math.max(0, Number(process.env.REPARSE_TARGET_RATE ?? 0) || 0);

/** Retry transient restart/network failures, but throw for 4xx and missing credentials so a permanent configuration
 * error does not spin. */
const MAX_ATTEMPTS = 5;

function isTransient(error: unknown): boolean {
  const cause = (error as { cause?: { code?: string } })?.cause;
  const code = cause?.code ?? (error as { code?: string })?.code;

  return (
    code === 'ECONNRESET' ||
    code === 'ECONNREFUSED' ||
    code === 'ETIMEDOUT' ||
    code === 'EAI_AGAIN' ||
    code === 'UND_ERR_SOCKET' ||
    /\b(502|503|504)\b/.test(String((error as Error)?.message ?? ''))
  );
}

async function parseWithRetry(texts: string[]): Promise<SlimToken[][]> {
  let lastError: unknown;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      return await segmentParser.parse(texts);
    } catch (error) {
      lastError = error;
      if (!isTransient(error)) throw error;

      // Backs off so a parser restart (the Sudachi sidecar rebooting or being swapped) is ridden out
      // rather than burning all the attempts in a few seconds.
      const delayMs = Math.min(30_000, 2_000 * 2 ** (attempt - 1));
      logger.warn({ err: error, attempt, delayMs, parser: segmentParser.version }, 'Parse failed, retrying');
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }

  throw lastError;
}

function parseArgs(): { after: number; stale: boolean } {
  const args = process.argv.slice(2);
  let after = 0;
  let stale = false;

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--after') {
      after = Number(args[i + 1]);
      if (!Number.isFinite(after)) {
        throw new Error(`--after expects a number, got: ${args[i + 1]}`);
      }
      i++;
    } else if (args[i] === '--stale') {
      stale = true;
    } else {
      throw new Error(`Unknown argument: ${args[i]} (expected --after <id> or --stale)`);
    }
  }

  return { after, stale };
}

interface PageRow {
  id: number;
  content: string;
  media_id: number;
  content_english: string;
  content_spanish: string;
}

async function main(): Promise<void> {
  const { after, stale } = parseArgs();
  const version = segmentParser.version;

  await AppDataSource.initialize();

  // With --stale, `$2` is the active version and rows already carrying it are left alone; without it `$2` is null and
  // `IS DISTINCT FROM NULL` matches every row, including rows never parsed.
  const skipVersion = stale ? version : null;
  const [count]: Array<{ total: number }> = await AppDataSource.query(
    `SELECT count(*)::int AS total FROM "Segment" WHERE id > $1 AND ($2::text IS NULL OR parser_version IS DISTINCT FROM $2)`,
    [after, skipVersion],
  );
  const total = count?.total ?? 0;

  logger.info({ after, total, stale, parser: version, pageSize: PAGE_SIZE, prefetch: PREFETCH }, 'reparse starting');

  let readCursor = after;
  let written = 0;
  let totalChanged = 0;
  let totalCacheHits = 0;
  let totalBatchDedupes = 0;
  let lastWrittenId = after;
  const startedAt = Date.now();
  const cache = new SentenceParseCache<string>();

  await runPipelined({
    prefetch: PREFETCH,
    readNext: async (): Promise<PageRow[] | null> => {
      const rows: PageRow[] = await AppDataSource.query(
        `SELECT id, content, media_id, content_english, content_spanish
           FROM "Segment"
          WHERE id > $1
            AND ($3::text IS NULL OR parser_version IS DISTINCT FROM $3)
          ORDER BY id
          LIMIT $2`,
        [readCursor, PAGE_SIZE, skipVersion],
      );
      if (rows.length === 0) return null;
      readCursor = (rows[rows.length - 1] as PageRow).id;
      return rows;
    },
    parsePage: async (rows) => {
      const started = Date.now();
      const batch = await cache.resolveBatch(
        rows.map((row) => row.content),
        async (misses) => (await parseWithRetry(misses)).map((tokens) => JSON.stringify(tokens)),
      );
      // After the cache, which one line of several titles shares: each title reads its names its own way.
      const namesOf = await loadTitleNames(
        AppDataSource,
        rows.map((row) => row.media_id),
      );
      const payloads = rows.map((row, i) => {
        const parsed = batch.values[i] as string;
        const names = namesOf(row.media_id);
        if (names.size === 0) return parsed;
        const translations = { english: row.content_english, spanish: row.content_spanish };
        return JSON.stringify(applyNames(JSON.parse(parsed) as SlimToken[], names, translations));
      });
      return { payloads, cacheHits: batch.cacheHits, batchDedupes: batch.batchDedupes, started };
    },
    writePage: async (rows, parsed) => {
      const [res]: Array<{ changed_count: number }> = await AppDataSource.query(
        `WITH incoming AS (
           SELECT * FROM unnest($1::int[], $2::jsonb[]) AS t(id, payload)
         ),
         diff AS (
           SELECT i.id, i.payload, (s.tokens IS DISTINCT FROM i.payload) AS changed
             FROM incoming i
             JOIN "Segment" s ON s.id = i.id
         ),
         updated AS (
           UPDATE "Segment" AS s
              SET tokens = CASE WHEN d.changed THEN d.payload ELSE s.tokens END,
                  parser_version = $3
             FROM diff d
            WHERE s.id = d.id
         ),
         recorded AS (
           INSERT INTO "SegmentTokenChange" (segment_id, changed_at)
           SELECT id, now() FROM diff WHERE changed
           ON CONFLICT (segment_id) DO UPDATE SET changed_at = excluded.changed_at
         )
         SELECT count(*)::int AS changed_count FROM diff WHERE changed`,
        [rows.map((row) => row.id), parsed.payloads, version],
      );

      lastWrittenId = (rows[rows.length - 1] as PageRow).id;
      written += rows.length;
      totalChanged += res?.changed_count ?? 0;
      totalCacheHits += parsed.cacheHits;
      totalBatchDedupes += parsed.batchDedupes;

      const elapsedSec = Math.max(0.001, (Date.now() - startedAt) / 1000);
      const rate = Math.round(written / elapsedSec);
      const remaining = Math.max(0, total - written);
      const eta = rate > 0 ? formatEta(remaining / rate) : 'n/a';
      const changedPct = written > 0 ? Number(((totalChanged / written) * 100).toFixed(1)) : 0;
      const cacheHitPct = written > 0 ? Number((((totalCacheHits + totalBatchDedupes) / written) * 100).toFixed(1)) : 0;

      logger.info(
        { written, total, changed: totalChanged, changedPct, cacheHitPct, rate, eta, lastId: lastWrittenId },
        'reparse progress',
      );

      if (TARGET_RATE > 0) {
        const budgetMs = (rows.length / TARGET_RATE) * 1000;
        const spentMs = Date.now() - parsed.started;
        if (spentMs < budgetMs) {
          await new Promise((resolve) => setTimeout(resolve, budgetMs - spentMs));
        }
      }
    },
  });

  logger.info(
    {
      written,
      changed: totalChanged,
      changedPct: written > 0 ? Number(((totalChanged / written) * 100).toFixed(1)) : 0,
      cacheHits: totalCacheHits + totalBatchDedupes,
      lastId: lastWrittenId,
      seconds: Math.round((Date.now() - startedAt) / 1000),
    },
    'reparse finished',
  );
}

runWithDatabase('reparse', main);
