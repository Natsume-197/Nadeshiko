import type { RequestHandler } from 'express';
import { fromNodeHeaders } from 'better-auth/node';
import { auth } from '@config/auth';
import { invalidateApiKeyCacheForUser, invalidateUserCache } from '@app/middleware/authCacheStore';
import { type AdminAuditAction, accountLabel, recordAdminAction } from '@app/services/admin/auditLog';

const AUTH_MUTATION_ROUTES = new Set<string>([
  '/v1/auth/api-key/create',
  '/v1/auth/api-key/update',
  '/v1/auth/api-key/delete',
  '/v1/auth/sign-out',
  '/v1/auth/revoke-session',
  '/v1/auth/revoke-sessions',
  '/v1/auth/revoke-other-sessions',
  '/v1/auth/delete-user',
]);

/** Admin mutations act on `body.userId`, not the caller: a demoted or banned user must not keep the cached role or
 * ban state on their live session for the cache TTL. */
const ADMIN_TARGET_MUTATION_ROUTES = new Set<string>([
  '/v1/auth/admin/impersonate-user',
  '/v1/auth/admin/set-role',
  '/v1/auth/admin/ban-user',
  '/v1/auth/admin/unban-user',
  '/v1/auth/admin/update-user',
  '/v1/auth/admin/remove-user',
]);

function normalizePath(pathname: string): string {
  return pathname.endsWith('/') && pathname.length > 1 ? pathname.slice(0, -1) : pathname;
}

function shouldTrackAuthMutation(method: string, pathname: string): boolean {
  if (method.toUpperCase() !== 'POST') {
    return false;
  }

  return AUTH_MUTATION_ROUTES.has(normalizePath(pathname));
}

async function resolveAuthenticatedUserId(headers: NodeJS.Dict<string | string[]>): Promise<number | null> {
  try {
    const sessionData = await auth.api.getSession({
      headers: fromNodeHeaders(headers),
      // Use `disableRefresh`: this lookup needs identity only and must not consume a renewal it cannot return.
      query: { disableCookieCache: true, disableRefresh: true },
    });

    const userId = Number(sessionData?.user?.id);
    return Number.isInteger(userId) && userId > 0 ? userId : null;
  } catch {
    return null;
  }
}

function resolveAdminTargetUserId(method: string, pathname: string, body: unknown): number | null {
  if (method.toUpperCase() !== 'POST' || !ADMIN_TARGET_MUTATION_ROUTES.has(normalizePath(pathname))) {
    return null;
  }

  const userId = Number((body as { userId?: unknown } | undefined)?.userId);
  return Number.isInteger(userId) && userId > 0 ? userId : null;
}

function invalidateOnSuccess(res: Parameters<RequestHandler>[1], userId: number): void {
  res.on('finish', () => {
    if (res.statusCode < 200 || res.statusCode >= 300) {
      return;
    }

    invalidateUserCache(userId);
    invalidateApiKeyCacheForUser(userId);
  });
}

/** Admin auth-plugin routes that go in the admin audit log, by the action they record. */
const AUDITED_ADMIN_ROUTES: Record<string, AdminAuditAction> = {
  '/v1/auth/admin/ban-user': 'user.ban',
  '/v1/auth/admin/unban-user': 'user.unban',
  '/v1/auth/admin/impersonate-user': 'user.impersonate',
};

function auditOnSuccess(
  res: Parameters<RequestHandler>[1],
  action: AdminAuditAction,
  actorId: number | null,
  targetUserId: number,
  body: unknown,
): void {
  const { banReason, banExpiresIn } = (body ?? {}) as { banReason?: unknown; banExpiresIn?: unknown };
  const details =
    action === 'user.ban'
      ? {
          reason: typeof banReason === 'string' && banReason ? banReason.slice(0, 200) : null,
          expiresInSeconds: typeof banExpiresIn === 'number' ? banExpiresIn : null,
        }
      : {};

  res.on('finish', () => {
    if (res.statusCode < 200 || res.statusCode >= 300) return;
    void accountLabel(targetUserId)
      .catch(() => null)
      .then((targetLabel) => recordAdminAction({ actorId, action, targetUserId, targetLabel, details }));
  });
}

export const invalidateAuthCachesAfterMutation: RequestHandler = async (req, res, next) => {
  const pathname = req.path || req.originalUrl.split('?')[0] || '';

  // The admin plugin authorizes the caller; a 2xx is the proof the target changed.
  const targetUserId = resolveAdminTargetUserId(req.method, pathname, req.body);
  if (targetUserId) {
    invalidateOnSuccess(res, targetUserId);
    const action = AUDITED_ADMIN_ROUTES[normalizePath(pathname)];
    if (action) {
      // Resolve the actor before the handler runs: impersonation replaces the caller's session.
      auditOnSuccess(res, action, await resolveAuthenticatedUserId(req.headers), targetUserId, req.body);
    }
    next();
    return;
  }

  if (!shouldTrackAuthMutation(req.method, pathname)) {
    next();
    return;
  }

  const userId = await resolveAuthenticatedUserId(req.headers);
  if (!userId) {
    next();
    return;
  }

  invalidateOnSuccess(res, userId);
  next();
};
