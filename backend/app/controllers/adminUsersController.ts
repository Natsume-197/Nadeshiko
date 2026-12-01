import type {
  DeleteAdminUser,
  GetAdminUser,
  GetAdminUsersWithProviders,
  RevokeAdminUserSessions,
  UpdateAdminUserRole,
} from 'generated/routes/admin';
import type { t_AdminUserDetail, t_AdminUserWithProviders } from 'generated/models';
import { User, UserRoleType } from '@app/models';
import { config } from '@config/config';
import { logger } from '@config/log';
import { Cache } from '@lib/cache';
import { InvalidRequestError, NotFoundError } from '@app/errors';
import { assertUser } from '@app/middleware/authentication';
import { invalidateApiKeyCacheForUser, invalidateUserCache } from '@app/middleware/authCacheStore';
import { ADMIN_OVERVIEW_CACHE } from '@app/controllers/adminDashboardController';
import { quotaState } from '@app/controllers/adminQuotaController';
import { gcOrphanArtifacts } from '@app/services/dictionary/custom/service';
import { recordAdminAction } from '@app/services/admin/auditLog';

/** The entity's manager rather than `AppDataSource`, so tests run these on their own data source. */
const db = () => User.getRepository().manager;

/** Same definition the overview badge counts: an active membership that is actually paying. */
const ACTIVE_PATRON_SQL = `EXISTS (
  SELECT 1 FROM "PatreonConnection" pc
  WHERE pc.user_id = u.id AND pc.patron_status = 'active_patron' AND pc.entitled_amount_cents > 0
)`;

const SORT_COLUMNS = {
  createdAt: 'u.created_at',
  lastSeenAt: 'u.last_seen_at',
  name: 'lower(u.username)',
} as const;

interface AdminUserRow {
  id: number;
  name: string | null;
  email: string;
  role: UserRoleType;
  emailVerified: boolean;
  banned: boolean;
  banReason: string | null;
  banExpires: Date | null;
  lastSeenAt: Date | null;
  quotaOverride: number | null;
  isPatron: boolean;
  createdAt: Date;
  updatedAt: Date | null;
  providers: string[];
}

const USER_COLUMNS = `
  u.id,
  u.username AS name,
  u.email,
  u.role,
  u.is_verified AS "emailVerified",
  u.banned,
  u.ban_reason AS "banReason",
  u.ban_expires AS "banExpires",
  u.last_seen_at AS "lastSeenAt",
  u.quota_override AS "quotaOverride",
  ${ACTIVE_PATRON_SQL} AS "isPatron",
  u.created_at AS "createdAt",
  u.modified_at AS "updatedAt",
  COALESCE(
    array_agg(DISTINCT a.provider_id) FILTER (WHERE a.provider_id IS NOT NULL),
    ARRAY[]::text[]
  ) AS providers`;

function toAdminUserDTO(row: AdminUserRow): t_AdminUserWithProviders {
  return {
    id: row.id,
    name: row.name ?? '',
    email: row.email,
    role: row.role,
    emailVerified: row.emailVerified,
    banned: row.banned,
    banReason: row.banReason,
    banExpires: row.banExpires ? row.banExpires.toISOString() : null,
    lastSeenAt: row.lastSeenAt ? row.lastSeenAt.toISOString() : null,
    quotaOverride: row.quotaOverride,
    isPatron: Boolean(row.isPatron),
    createdAt: row.createdAt.toISOString(),
    updatedAt: (row.updatedAt ?? row.createdAt).toISOString(),
    providers: row.providers,
  };
}

async function findAdminUserRow(userId: number): Promise<AdminUserRow> {
  const [row]: AdminUserRow[] = await db().query(
    `SELECT ${USER_COLUMNS}
      FROM "User" u
      LEFT JOIN account a ON a.user_id = u.id
      WHERE u.id = $1 AND u.is_active = true
      GROUP BY u.id`,
    [userId],
  );
  if (!row) throw new NotFoundError(`User with ID ${userId} not found`);
  return row;
}

export const getAdminUsersWithProviders: GetAdminUsersWithProviders = async ({ query }, respond) => {
  const conditions = ['u.is_active = true'];
  const filterParams: (string | number)[] = [];
  const bind = (value: string | number) => {
    filterParams.push(value);
    return `$${filterParams.length}`;
  };

  const search = query.search?.trim() ?? '';
  if (search) {
    const p = bind(`%${search}%`);
    conditions.push(`(u.email ILIKE ${p} OR u.username ILIKE ${p})`);
  }
  if (query.role) conditions.push(`u.role = ${bind(query.role)}`);
  // A lapsed temporary ban still has `banned = true` until the next sign-in clears it; it no longer bans.
  if (query.status === 'banned') {
    conditions.push('u.banned = true AND (u.ban_expires IS NULL OR u.ban_expires > now())');
  } else if (query.status === 'active') {
    conditions.push('(u.banned = false OR u.ban_expires <= now())');
  }
  if (query.segment === 'patrons') conditions.push(ACTIVE_PATRON_SQL);
  if (query.segment === 'overrides') conditions.push('u.quota_override IS NOT NULL');

  const where = conditions.join(' AND ');
  const sortColumn = SORT_COLUMNS[query.sort ?? 'createdAt'];
  const direction = query.order === 'asc' ? 'ASC' : 'DESC';
  const limitParam = `$${filterParams.length + 1}`;
  const offsetParam = `$${filterParams.length + 2}`;

  const [rows, countRows]: [AdminUserRow[], { count: string }[]] = await Promise.all([
    db().query(
      `SELECT ${USER_COLUMNS}
        FROM "User" u
        LEFT JOIN account a ON a.user_id = u.id
        WHERE ${where}
        GROUP BY u.id
        ORDER BY ${sortColumn} ${direction} NULLS LAST, u.id ${direction}
        LIMIT ${limitParam} OFFSET ${offsetParam}`,
      [...filterParams, query.limit, query.offset],
    ),
    db().query(`SELECT COUNT(*) AS count FROM "User" u WHERE ${where}`, filterParams),
  ]);

  return respond.with200().body({
    users: rows.map(toAdminUserDTO),
    total: Number(countRows[0]?.count ?? 0),
  });
};

interface SessionRow {
  id: string;
  createdAt: Date;
  updatedAt: Date;
  expiresAt: Date;
  userAgent: string | null;
  country: string | null;
  impersonated: boolean;
}

export const getAdminUser: GetAdminUser = async ({ params }, respond) => {
  const row = await findAdminUserRow(params.userId);
  const user = await User.findOneOrFail({ where: { id: params.userId } });

  const [quota, [patreon], trackers, sessions, [counts]] = await Promise.all([
    quotaState(user),
    db().query(
      `SELECT patron_status AS "patronStatus", entitled_amount_cents AS "entitledAmountCents",
          entitled_tier_ids AS "entitledTierIds", membership_checked_at AS "membershipCheckedAt"
        FROM "PatreonConnection" WHERE user_id = $1`,
      [user.id],
    ) as Promise<
      {
        patronStatus: string | null;
        entitledAmountCents: number;
        entitledTierIds: string[];
        membershipCheckedAt: Date;
      }[]
    >,
    db().query(
      `SELECT provider, external_username AS username FROM "TrackerConnection" WHERE user_id = $1 ORDER BY provider`,
      [user.id],
    ) as Promise<{ provider: string; username: string | null }[]>,
    db().query(
      `SELECT id::text, created_at AS "createdAt", updated_at AS "updatedAt", expires_at AS "expiresAt",
          user_agent AS "userAgent", country, impersonated_by IS NOT NULL AS impersonated
        FROM session WHERE user_id = $1 AND expires_at > now()
        ORDER BY updated_at DESC`,
      [user.id],
    ) as Promise<SessionRow[]>,
    db().query(
      `SELECT
          (SELECT COUNT(*)::int FROM "Report" WHERE user_id = $1) AS reports,
          (SELECT COUNT(*)::int FROM "ContentRequest" WHERE requester_user_id = $1) AS requests,
          (SELECT COUNT(*)::int FROM "Feedback" WHERE user_id = $1) AS feedback,
          (SELECT COUNT(*)::int FROM "Collection" WHERE user_id = $1) AS collections,
          (SELECT COUNT(*)::int FROM apikey WHERE "referenceId" = $1::text) AS "apiKeys"`,
      [user.id],
    ) as Promise<t_AdminUserDetail['counts'][]>,
  ]);

  const body: t_AdminUserDetail = {
    user: toAdminUserDTO(row),
    signupCountry: user.signupCountry ?? null,
    lastSeenCountry: user.lastSeenCountry ?? null,
    quota,
    patreon: patreon
      ? {
          patronStatus: patreon.patronStatus,
          entitledAmountCents: patreon.entitledAmountCents,
          entitledTierIds: patreon.entitledTierIds ?? [],
          membershipCheckedAt: new Date(patreon.membershipCheckedAt).toISOString(),
        }
      : null,
    trackers,
    sessions: sessions.map((s) => ({
      id: s.id,
      createdAt: new Date(s.createdAt).toISOString(),
      updatedAt: new Date(s.updatedAt).toISOString(),
      expiresAt: new Date(s.expiresAt).toISOString(),
      userAgent: s.userAgent,
      country: s.country,
      impersonated: Boolean(s.impersonated),
    })),
    counts: {
      reports: Number(counts?.reports ?? 0),
      requests: Number(counts?.requests ?? 0),
      feedback: Number(counts?.feedback ?? 0),
      collections: Number(counts?.collections ?? 0),
      apiKeys: Number(counts?.apiKeys ?? 0),
    },
  };

  return respond.with200().body(body);
};

export const updateAdminUserRole: UpdateAdminUserRole = async ({ params, body }, respond, req) => {
  const actor = assertUser(req);
  if (actor.id === params.userId) {
    throw new InvalidRequestError('You cannot change your own role.');
  }

  const before = await findAdminUserRow(params.userId);
  await User.update({ id: params.userId }, { role: body.role as UserRoleType });
  invalidateUserCache(params.userId);

  logger.info(
    {
      event: 'admin.user.role_updated',
      'actor.id': actor.id,
      'target.id': params.userId,
      from: before.role,
      to: body.role,
    },
    'Account role updated',
  );
  await recordAdminAction({
    actorId: actor.id,
    action: 'user.role',
    targetUserId: params.userId,
    targetLabel: before.email,
    details: { from: before.role, to: body.role },
  });

  return respond.with200().body(toAdminUserDTO(await findAdminUserRow(params.userId)));
};

export const revokeAdminUserSessions: RevokeAdminUserSessions = async ({ params }, respond, req) => {
  const actor = assertUser(req);
  const target = await findAdminUserRow(params.userId);

  const [, revoked]: [unknown, number] = await db().query(`DELETE FROM session WHERE user_id = $1`, [params.userId]);
  invalidateUserCache(params.userId);

  logger.info(
    { event: 'admin.user.sessions_revoked', 'actor.id': actor.id, 'target.id': params.userId, revoked },
    'Account signed out everywhere',
  );
  await recordAdminAction({
    actorId: actor.id,
    action: 'user.sessions_revoked',
    targetUserId: params.userId,
    targetLabel: target.email,
    details: { revoked: Number(revoked ?? 0) },
  });

  return respond.with200().body({ revoked: Number(revoked ?? 0) });
};

export const deleteAdminUser: DeleteAdminUser = async ({ params }, respond, req) => {
  const actor = assertUser(req);
  if (actor.id === params.userId) {
    throw new InvalidRequestError('You cannot delete your own account from here.');
  }

  const target = await findAdminUserRow(params.userId);
  if (target.role === UserRoleType.ADMIN) {
    throw new InvalidRequestError('Change the role of an admin account before deleting it.');
  }

  // API keys reference the account by a text id, without a foreign key, so they would outlive it.
  await db().transaction(async (manager) => {
    await manager.query(`DELETE FROM apikey WHERE "referenceId" = $1::text`, [params.userId]);
    await manager.query(`DELETE FROM "User" WHERE id = $1`, [params.userId]);
  });

  invalidateUserCache(params.userId);
  invalidateApiKeyCacheForUser(params.userId);
  Cache.invalidate(ADMIN_OVERVIEW_CACHE);

  if (config.USER_DICTIONARIES_ENABLED) {
    void gcOrphanArtifacts().catch((error) =>
      logger.warn({ err: error }, 'Could not delete custom dictionaries after an admin account deletion'),
    );
  }

  logger.info(
    { event: 'admin.user.deleted', 'actor.id': actor.id, 'target.id': params.userId, 'target.role': target.role },
    'Account deleted by an admin',
  );
  await recordAdminAction({
    actorId: actor.id,
    action: 'user.deleted',
    targetUserId: params.userId,
    targetLabel: target.email,
    details: { role: target.role, name: target.name },
  });

  return respond.with204().body();
};
