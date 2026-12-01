import { In } from 'typeorm';
import type { GetAdminApiUsage, GetAdminDictionaries, ListAdminAuditLog } from 'generated/routes/admin';
import type { t_AdminApiUsageRow, t_AdminAuditEntry, t_AdminDictionariesOverview } from 'generated/models';
import { AccountQuotaUsage, User } from '@app/models';
import { config } from '@config/config';
import { resolveEffectiveQuota } from '@app/services/quota/effectiveQuota';

const db = () => User.getRepository().manager;

/** An import still `processing` with no heartbeat for this long is shown as stuck. */
const STALLED_IMPORT_MINUTES = 30;
const TOP_ACCOUNTS = 15;

interface AuditRow {
  id: number;
  action: string;
  actorId: number | null;
  actorName: string | null;
  targetUserId: number | null;
  targetLabel: string | null;
  targetExists: boolean;
  details: Record<string, unknown> | null;
  createdAt: Date;
}

export const listAdminAuditLog: ListAdminAuditLog = async ({ query }, respond) => {
  const conditions: string[] = [];
  const params: (string | number)[] = [];
  const bind = (value: string | number) => {
    params.push(value);
    return `$${params.length}`;
  };

  if (query.targetUserId) conditions.push(`l.target_user_id = ${bind(query.targetUserId)}`);
  const action = query.action?.trim();
  if (action) {
    // `user.` lists every account action; anything else is matched exactly.
    conditions.push(
      action.endsWith('.')
        ? `l.action LIKE ${bind(`${action.replace(/[%_\\]/g, '\\$&')}%`)}`
        : `l.action = ${bind(action)}`,
    );
  }

  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const limit = query.limit ?? 25;
  const offset = query.offset ?? 0;

  const [rows, countRows]: [AuditRow[], { total: number }[]] = await Promise.all([
    db().query(
      `SELECT l.id, l.action, l.actor_id AS "actorId", a.username AS "actorName",
          l.target_user_id AS "targetUserId", l.target_label AS "targetLabel", t.id IS NOT NULL AS "targetExists", l.details, l.created_at AS "createdAt"
        FROM "AdminAuditLog" l
        LEFT JOIN "User" a ON a.id = l.actor_id
        LEFT JOIN "User" t ON t.id = l.target_user_id
        ${where}
        ORDER BY l.created_at DESC, l.id DESC
        LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, offset],
    ),
    db().query(`SELECT COUNT(*)::int AS total FROM "AdminAuditLog" l ${where}`, params),
  ]);

  const items: t_AdminAuditEntry[] = rows.map((row) => ({
    id: row.id,
    action: row.action,
    actorId: row.actorId,
    actorName: row.actorName,
    targetUserId: row.targetUserId,
    targetLabel: row.targetLabel,
    targetExists: Boolean(row.targetExists),
    details: row.details ?? {},
    createdAt: new Date(row.createdAt).toISOString(),
  }));

  return respond.with200().body({ items, total: Number(countRows[0]?.total ?? 0) });
};

interface UsageRow {
  userId: number;
  requestCount: number;
}

export const getAdminApiUsage: GetAdminApiUsage = async ({ query }, respond) => {
  const period = query.period ?? AccountQuotaUsage.getCurrentPeriodYyyymm();
  const limit = query.limit ?? 25;
  const offset = query.offset ?? 0;

  const [rows, totals, periodRows]: [UsageRow[], { total: number; requests: string | null }[], { period: number }[]] =
    await Promise.all([
      db().query(
        `SELECT user_id AS "userId", request_count AS "requestCount"
          FROM "AccountQuotaUsage"
          WHERE period_yyyymm = $1 AND request_count > 0
          ORDER BY request_count DESC, user_id
          LIMIT $2 OFFSET $3`,
        [period, limit, offset],
      ),
      db().query(
        `SELECT COUNT(*)::int AS total, SUM(request_count)::bigint AS requests
          FROM "AccountQuotaUsage" WHERE period_yyyymm = $1 AND request_count > 0`,
        [period],
      ),
      db().query(
        `SELECT DISTINCT period_yyyymm AS period FROM "AccountQuotaUsage"
          WHERE request_count > 0 ORDER BY period_yyyymm DESC LIMIT 12`,
      ),
    ]);

  const users = rows.length ? await User.find({ where: { id: In(rows.map((r) => r.userId)) } }) : [];
  const byId = new Map(users.map((u) => [u.id, u]));

  const items: t_AdminApiUsageRow[] = [];
  for (const row of rows) {
    const user = byId.get(row.userId);
    if (!user) continue;
    // Cached tiers and memberships: one page resolves up to 100 accounts.
    const quota = await resolveEffectiveQuota(user, { cached: true });
    items.push({
      userId: user.id,
      name: user.username ?? '',
      email: user.email,
      role: user.role,
      requestCount: Number(row.requestCount),
      monthlyQuotaLimit: quota.limit,
      quotaSource: quota.source,
      quotaOverride: user.quotaOverride,
    });
  }

  const periods = periodRows.map((r) => Number(r.period));
  if (!periods.includes(period)) periods.unshift(period);

  return respond.with200().body({
    period,
    periods,
    totalRequests: Number(totals[0]?.requests ?? 0),
    total: Number(totals[0]?.total ?? 0),
    items,
  });
};

export const getAdminDictionaries: GetAdminDictionaries = async (_params, respond) => {
  const [[summary], problems, topAccounts] = await Promise.all([
    db().query(
      `SELECT
          COUNT(*) FILTER (WHERE status = 'ready')::int AS ready,
          COUNT(*) FILTER (WHERE status = 'processing')::int AS processing,
          COUNT(*) FILTER (WHERE status = 'failed')::int AS failed,
          COALESCE(SUM(zip_bytes), 0)::bigint AS "zipBytes",
          COALESCE(SUM(sqlite_bytes), 0)::bigint AS "indexedBytes",
          (SELECT COUNT(*)::int FROM "UserDictionary") AS links,
          (SELECT COUNT(DISTINCT user_id)::int FROM "UserDictionary") AS accounts,
          (SELECT COUNT(*)::int FROM "UserDictionaryUpload" WHERE status = 'reserved' AND expires_at > now()) AS "pendingUploads"
        FROM "UserDictionaryArtifact"`,
    ),
    db().query(
      `SELECT a.id, a.title, a.revision, a.status, a.error_message AS "errorMessage", a.zip_bytes AS "zipBytes",
          a.created_at AS "createdAt", a.import_started_at AS "importStartedAt",
          COALESCE(
            json_agg(json_build_object('userId', u.id, 'email', u.email)) FILTER (WHERE u.id IS NOT NULL),
            '[]'::json
          ) AS accounts
        FROM "UserDictionaryArtifact" a
        LEFT JOIN "UserDictionary" d ON d.artifact_id = a.id
        LEFT JOIN "User" u ON u.id = d.user_id
        WHERE a.status = 'failed'
           OR (a.status = 'processing'
               AND COALESCE(a.import_heartbeat_at, a.import_started_at, a.created_at) < now() - make_interval(mins => $1))
        GROUP BY a.id
        ORDER BY a.created_at DESC
        LIMIT 50`,
      [STALLED_IMPORT_MINUTES],
    ),
    db().query(
      `SELECT u.id AS "userId", u.username AS name, u.email,
          COUNT(*)::int AS dictionaries, COALESCE(SUM(a.sqlite_bytes), 0)::bigint AS "indexedBytes"
        FROM "UserDictionary" d
        JOIN "User" u ON u.id = d.user_id
        JOIN "UserDictionaryArtifact" a ON a.id = d.artifact_id
        GROUP BY u.id
        ORDER BY "indexedBytes" DESC
        LIMIT $1`,
      [TOP_ACCOUNTS],
    ),
  ]);

  const body: t_AdminDictionariesOverview = {
    enabled: Boolean(config.USER_DICTIONARIES_ENABLED),
    artifacts: {
      ready: Number(summary?.ready ?? 0),
      processing: Number(summary?.processing ?? 0),
      failed: Number(summary?.failed ?? 0),
      zipBytes: Number(summary?.zipBytes ?? 0),
      indexedBytes: Number(summary?.indexedBytes ?? 0),
    },
    links: Number(summary?.links ?? 0),
    accounts: Number(summary?.accounts ?? 0),
    pendingUploads: Number(summary?.pendingUploads ?? 0),
    problems: (problems as Record<string, unknown>[]).map((p) => ({
      id: Number(p.id),
      title: String(p.title),
      revision: String(p.revision),
      status: p.status as 'processing' | 'failed',
      errorMessage: (p.errorMessage as string | null) ?? null,
      zipBytes: Number(p.zipBytes),
      createdAt: new Date(p.createdAt as string).toISOString(),
      importStartedAt: p.importStartedAt ? new Date(p.importStartedAt as string).toISOString() : null,
      accounts: (p.accounts as { userId: number; email: string }[]) ?? [],
    })),
    topAccounts: (topAccounts as Record<string, unknown>[]).map((a) => ({
      userId: Number(a.userId),
      name: String(a.name ?? ''),
      email: String(a.email),
      dictionaries: Number(a.dictionaries),
      indexedBytes: Number(a.indexedBytes),
    })),
  };

  return respond.with200().body(body);
};
