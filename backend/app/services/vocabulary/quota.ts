import { createHash } from 'node:crypto';
import type { DataSource } from 'typeorm';
import type { ComprehensionLevel } from '@app/services/search/segmentDocument/comprehensionFilter';

export const FREE_DAILY_SMART_SEARCH_LIMIT = 10;
export const SMART_SEARCH_FEATURE = 'smart-search';
export const TRIAL_DURATION_DAYS = 7;

/** When `SMART_SEARCH_BETA_OPEN=true`, all logged-in readers can use i+0..i+3 freely during the open Beta. */
export function isSmartSearchBetaOpen(): boolean {
  return process.env.SMART_SEARCH_BETA_OPEN === 'true';
}

export interface SmartSearchAccess {
  unlimited: boolean;
  betaOpen: boolean;
  trialActive: boolean;
  trialAvailable: boolean;
  trialEndsAt: string | null;
}

export function resolveSmartSearchAccess(
  user: { role?: string; smartSearchTrialEndsAt?: Date | null },
  tierFeatures: readonly string[] | null | undefined,
  now: Date = new Date(),
  betaOpen: boolean = isSmartSearchBetaOpen(),
): SmartSearchAccess {
  const hasTierFeature = Boolean(tierFeatures?.includes(SMART_SEARCH_FEATURE));
  const isAdmin = user.role === 'ADMIN';
  const trialEndsAt = user.smartSearchTrialEndsAt ?? null;
  const trialActive = trialEndsAt !== null && trialEndsAt.getTime() > now.getTime();
  const trialAvailable = trialEndsAt === null && !hasTierFeature && !isAdmin && !betaOpen;

  return {
    unlimited: hasTierFeature || isAdmin || trialActive || betaOpen,
    betaOpen,
    trialActive,
    trialAvailable,
    trialEndsAt: trialEndsAt ? trialEndsAt.toISOString() : null,
  };
}

/**
 * The i+0..i+3 search filter requires Seed membership, an active 7-day trial, admin, or `SMART_SEARCH_BETA_OPEN=true`.
 * Profile, imports, per-title word coverage, and i+N badges on regular searches stay free for all logged-in readers.
 */
export function isComprehensionLevelAllowed(access: SmartSearchAccess, _level: ComprehensionLevel): boolean {
  return access.unlimited;
}

/** Deterministic idempotency key for a Smart Search query so paging, reloads and retries never double-count. */
export function buildSmartSearchHash(input: {
  userId: number;
  query: string;
  level: ComprehensionLevel;
  mode: 'exact' | 'at_most';
  filtersKey: string;
  vocabularyRevision: number;
}): string {
  return createHash('sha256')
    .update(
      `${input.userId}|${input.vocabularyRevision}|${input.level}|${input.mode}|${input.query}|${input.filtersKey}`,
    )
    .digest('hex')
    .slice(0, 24);
}

export interface QuotaCheckResult {
  allowed: boolean;
  alreadyCounted: boolean;
  used: number;
  remaining: number;
  limit: number;
  resetAtUtc: string;
}

function nextUtcMidnightIso(now: Date = new Date()): string {
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 0, 0, 0));
  return next.toISOString();
}

function utcDateString(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

/** Read-only pre-check before hitting ES so already-exhausted accounts do not run ES queries. */
export async function checkSmartSearchQuota(
  dataSource: DataSource,
  userId: number,
  searchHash: string,
  limit: number = FREE_DAILY_SMART_SEARCH_LIMIT,
  now: Date = new Date(),
): Promise<QuotaCheckResult> {
  const usageDate = utcDateString(now);
  const resetAtUtc = nextUtcMidnightIso(now);
  const rows: Array<{ count: number; has_hash: boolean }> = await dataSource.query(
    `SELECT count, ($3 = ANY(search_hashes)) AS has_hash
       FROM "SmartSearchQuotaUsage"
      WHERE user_id = $1 AND usage_date = $2::date`,
    [userId, usageDate, searchHash],
  );
  const row = rows[0] ?? { count: 0, has_hash: false };
  const allowed = row.has_hash || row.count < limit;
  return {
    allowed,
    alreadyCounted: row.has_hash,
    used: row.count,
    remaining: Math.max(0, limit - row.count),
    limit,
    resetAtUtc,
  };
}

/**
 * Atomically checks and consumes 1 free daily Smart Search unit (idempotent on `searchHash`).
 * Concurrent requests for the same user cannot exceed `limit`.
 */
export async function consumeSmartSearchQuota(
  dataSource: DataSource,
  userId: number,
  searchHash: string,
  limit: number = FREE_DAILY_SMART_SEARCH_LIMIT,
  now: Date = new Date(),
): Promise<QuotaCheckResult> {
  const usageDate = utcDateString(now);
  const resetAtUtc = nextUtcMidnightIso(now);

  // Single atomic upsert: appends searchHash only if not already present AND count < limit.
  const rows: Array<{ count: number; has_hash: boolean }> = await dataSource.query(
    `INSERT INTO "SmartSearchQuotaUsage" (user_id, usage_date, search_hashes, count, updated_at)
     VALUES ($1, $2::date, ARRAY[$3::text], 1, now())
     ON CONFLICT (user_id, usage_date) DO UPDATE SET
       search_hashes = CASE
         WHEN $3 = ANY("SmartSearchQuotaUsage".search_hashes) THEN "SmartSearchQuotaUsage".search_hashes
         WHEN "SmartSearchQuotaUsage".count < $4 THEN array_append("SmartSearchQuotaUsage".search_hashes, $3)
         ELSE "SmartSearchQuotaUsage".search_hashes
       END,
       count = CASE
         WHEN $3 = ANY("SmartSearchQuotaUsage".search_hashes) THEN "SmartSearchQuotaUsage".count
         WHEN "SmartSearchQuotaUsage".count < $4 THEN "SmartSearchQuotaUsage".count + 1
         ELSE "SmartSearchQuotaUsage".count
       END,
       updated_at = now()
     RETURNING count, ($3 = ANY(search_hashes)) AS has_hash`,
    [userId, usageDate, searchHash, limit],
  );

  const row = rows[0] ?? { count: 0, has_hash: false };
  return {
    allowed: row.has_hash,
    alreadyCounted: row.has_hash && row.count <= limit,
    used: row.count,
    remaining: Math.max(0, limit - row.count),
    limit,
    resetAtUtc,
  };
}

/** Grants a one-time 7-day Smart Search trial on the account; returns the trial end date or `null` if already used. */
export async function grantSmartSearchTrial(
  dataSource: DataSource,
  userId: number,
  now: Date = new Date(),
): Promise<Date | null> {
  const endsAt = new Date(now.getTime() + TRIAL_DURATION_DAYS * 24 * 60 * 60 * 1000);
  const rows: Array<{ smart_search_trial_ends_at: Date }> = await dataSource.query(
    `UPDATE "User"
        SET smart_search_trial_ends_at = $2
      WHERE id = $1 AND smart_search_trial_ends_at IS NULL
    RETURNING smart_search_trial_ends_at`,
    [userId, endsAt],
  );
  return rows[0]?.smart_search_trial_ends_at ?? null;
}
