import { beforeAll, beforeEach, afterAll, describe, expect, it, vi, type Mock } from 'vitest';
import type { NextFunction, Request, Response } from 'express';
import { auth } from '@config/auth';
import { invalidateAuthCachesAfterMutation } from '@app/middleware/authCacheInvalidation';
import * as authCacheStore from '@app/middleware/authCacheStore';
import * as auditLog from '@app/services/admin/auditLog';

let mockGetSession: Mock<any>;
let invalidateUserCacheSpy: Mock<any>;
let invalidateApiKeyCacheSpy: Mock<any>;
let recordAdminActionSpy: Mock<any>;
let accountLabelSpy: Mock<any>;

beforeAll(() => {
  mockGetSession = vi.spyOn(auth.api, 'getSession') as any;
  invalidateUserCacheSpy = vi.spyOn(authCacheStore, 'invalidateUserCache') as any;
  invalidateApiKeyCacheSpy = vi.spyOn(authCacheStore, 'invalidateApiKeyCacheForUser') as any;
  recordAdminActionSpy = vi.spyOn(auditLog, 'recordAdminAction').mockResolvedValue(undefined) as any;
  accountLabelSpy = vi.spyOn(auditLog, 'accountLabel').mockResolvedValue('target@x.test') as any;
});

afterAll(() => {
  mockGetSession.mockRestore();
  invalidateUserCacheSpy.mockRestore();
  invalidateApiKeyCacheSpy.mockRestore();
  recordAdminActionSpy.mockRestore();
  accountLabelSpy.mockRestore();
});

beforeEach(() => {
  mockGetSession.mockReset();
  invalidateUserCacheSpy.mockClear();
  invalidateApiKeyCacheSpy.mockClear();
  recordAdminActionSpy.mockClear();
});

describe('invalidateAuthCachesAfterMutation', () => {
  it('invalidates caches after successful API key mutation', async () => {
    mockGetSession.mockResolvedValue({ user: { id: '42' } });

    const req = createRequest({
      method: 'POST',
      path: '/v1/auth/api-key/update',
      originalUrl: '/v1/auth/api-key/update',
      headers: {},
    });
    const { res, emitFinish } = createResponse(200);
    const next = vi.fn() as unknown as NextFunction;

    await invalidateAuthCachesAfterMutation(req, res, next);
    emitFinish();

    expect(next).toHaveBeenCalledTimes(1);
    expect(invalidateUserCacheSpy).toHaveBeenCalledWith(42);
    // Read identity without sliding the session; the following better-auth handler owns the renewed cookie and the
    // weekly refresh budget.
    expect(mockGetSession).toHaveBeenCalledWith(
      expect.objectContaining({ query: { disableCookieCache: true, disableRefresh: true } }),
    );
    expect(invalidateApiKeyCacheSpy).toHaveBeenCalledWith(42);
  });

  it('does not track non-mutation auth routes', async () => {
    const req = createRequest({
      method: 'GET',
      path: '/v1/auth/get-session',
      originalUrl: '/v1/auth/get-session',
      headers: {},
    });
    const { res } = createResponse(200);
    const next = vi.fn() as unknown as NextFunction;

    await invalidateAuthCachesAfterMutation(req, res, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(mockGetSession).not.toHaveBeenCalled();
    expect(invalidateUserCacheSpy).not.toHaveBeenCalled();
    expect(invalidateApiKeyCacheSpy).not.toHaveBeenCalled();
  });

  it('does not invalidate caches for failed mutation responses', async () => {
    mockGetSession.mockResolvedValue({ user: { id: '7' } });

    const req = createRequest({
      method: 'POST',
      path: '/v1/auth/api-key/delete',
      originalUrl: '/v1/auth/api-key/delete',
      headers: {},
    });
    const { res, emitFinish } = createResponse(401);
    const next = vi.fn() as unknown as NextFunction;

    await invalidateAuthCachesAfterMutation(req, res, next);
    emitFinish();

    expect(next).toHaveBeenCalledTimes(1);
    expect(invalidateUserCacheSpy).not.toHaveBeenCalled();
    expect(invalidateApiKeyCacheSpy).not.toHaveBeenCalled();
  });

  it.each(['/v1/auth/admin/set-role', '/v1/auth/admin/update-user'])(
    'invalidates the target user, not the admin, after %s',
    async (path) => {
      const req = createRequest({ method: 'POST', path, originalUrl: path, headers: {}, body: { userId: '77' } });
      const { res, emitFinish } = createResponse(200);
      const next = vi.fn() as unknown as NextFunction;

      await invalidateAuthCachesAfterMutation(req, res, next);
      emitFinish();

      expect(next).toHaveBeenCalledTimes(1);
      expect(mockGetSession).not.toHaveBeenCalled();
      expect(invalidateUserCacheSpy).toHaveBeenCalledExactlyOnceWith(77);
      expect(invalidateApiKeyCacheSpy).toHaveBeenCalledExactlyOnceWith(77);
    },
  );

  it('records a ban in the admin audit log with the acting admin, reason and length', async () => {
    mockGetSession.mockResolvedValue({ user: { id: '5' } });
    const path = '/v1/auth/admin/ban-user';
    const req = createRequest({
      method: 'POST',
      path,
      originalUrl: path,
      headers: {},
      body: { userId: 77, banReason: 'spam', banExpiresIn: 86_400 },
    });
    const { res, emitFinish } = createResponse(200);
    const next = vi.fn() as unknown as NextFunction;

    await invalidateAuthCachesAfterMutation(req, res, next);
    emitFinish();
    await new Promise((resolve) => setImmediate(resolve));

    expect(next).toHaveBeenCalledTimes(1);
    expect(invalidateUserCacheSpy).toHaveBeenCalledExactlyOnceWith(77);
    expect(recordAdminActionSpy).toHaveBeenCalledExactlyOnceWith({
      actorId: 5,
      action: 'user.ban',
      targetUserId: 77,
      targetLabel: 'target@x.test',
      details: { reason: 'spam', expiresInSeconds: 86_400 },
    });
  });

  it('does not audit a refused ban', async () => {
    mockGetSession.mockResolvedValue({ user: { id: '5' } });
    const path = '/v1/auth/admin/ban-user';
    const req = createRequest({ method: 'POST', path, originalUrl: path, headers: {}, body: { userId: 77 } });
    const { res, emitFinish } = createResponse(403);

    await invalidateAuthCachesAfterMutation(req, res, vi.fn() as unknown as NextFunction);
    emitFinish();
    await new Promise((resolve) => setImmediate(resolve));

    expect(recordAdminActionSpy).not.toHaveBeenCalled();
  });

  it('does not invalidate the target when the admin mutation is refused', async () => {
    const req = createRequest({
      method: 'POST',
      path: '/v1/auth/admin/set-role',
      originalUrl: '/v1/auth/admin/set-role',
      headers: {},
      body: { userId: '77', role: 'USER' },
    });
    const { res, emitFinish } = createResponse(403);
    const next = vi.fn() as unknown as NextFunction;

    await invalidateAuthCachesAfterMutation(req, res, next);
    emitFinish();

    expect(next).toHaveBeenCalledTimes(1);
    expect(invalidateUserCacheSpy).not.toHaveBeenCalled();
  });

  it('does not invalidate when no session user is available', async () => {
    mockGetSession.mockResolvedValue(null);

    const req = createRequest({
      method: 'POST',
      path: '/v1/auth/revoke-sessions',
      originalUrl: '/v1/auth/revoke-sessions',
      headers: {},
    });
    const { res, emitFinish } = createResponse(200);
    const next = vi.fn() as unknown as NextFunction;

    await invalidateAuthCachesAfterMutation(req, res, next);
    emitFinish();

    expect(next).toHaveBeenCalledTimes(1);
    expect(invalidateUserCacheSpy).not.toHaveBeenCalled();
    expect(invalidateApiKeyCacheSpy).not.toHaveBeenCalled();
  });
});

function createRequest(overrides: Partial<Request>): Request {
  return {
    method: 'POST',
    path: '/v1/auth/api-key/update',
    originalUrl: '/v1/auth/api-key/update',
    headers: {},
    ...overrides,
  } as Request;
}

function createResponse(statusCode: number): { res: Response; emitFinish: () => void } {
  const finishHandlers: (() => void)[] = [];
  const res = {
    statusCode,
    on(event: string, handler: () => void) {
      if (event === 'finish') {
        finishHandlers.push(handler);
      }
      return this;
    },
  } as unknown as Response;

  return {
    res,
    emitFinish: () => {
      for (const handler of finishHandlers) handler();
    },
  };
}
