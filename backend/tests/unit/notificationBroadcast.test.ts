import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PgBoss } from 'pg-boss';
import { Notification, NotificationBroadcast, PatreonConnection, User } from '@app/models';
import { InvalidRequestError, NotFoundError } from '@app/errors';
import * as settingsModule from '@app/services/notifications/settings';
import * as pgBossClient from '@app/workers/pgBossClient';
import { NOTIFICATION_BROADCAST_QUEUE } from '@app/workers/queueNames';
import {
  createNotificationBroadcast,
  dispatchNotificationBroadcast,
  toNotificationBroadcastJSON,
  validateRelativeLink,
} from '@app/services/notifications/broadcast';
import { registerNotificationBroadcastWorker } from '@app/workers/notificationBroadcastWorker';

function makeBroadcast(overrides: Partial<NotificationBroadcast> = {}): NotificationBroadcast {
  return {
    id: 10,
    publicId: '00000000-0000-4000-8000-000000000010',
    kind: 'site-announcement',
    audience: 'ALL',
    targetUserId: null,
    targetUser: null,
    title: 'Hello',
    message: 'World',
    linkUrl: '/news',
    linkLabel: 'Read more',
    status: 'QUEUED',
    recipientCount: 0,
    sentCount: 0,
    error: null,
    sentAt: null,
    createdBy: 1,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    save: vi.fn().mockImplementation(function (this: NotificationBroadcast) {
      return Promise.resolve(this);
    }),
    ...overrides,
  } as unknown as NotificationBroadcast;
}

describe('notifications/broadcast service & worker', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('validates relative links cleanly', () => {
    expect(validateRelativeLink(null)).toBeNull();
    expect(validateRelativeLink('')).toBeNull();
    expect(validateRelativeLink('  /blog/update  ')).toBe('/blog/update');
    expect(() => validateRelativeLink('http://example.com')).toThrow(InvalidRequestError);
    expect(() => validateRelativeLink('//example.com')).toThrow(InvalidRequestError);
  });

  it('rejects createNotificationBroadcast when disabled, empty, or target user missing', async () => {
    vi.spyOn(settingsModule, 'isChannelEnabled').mockResolvedValueOnce(false);
    await expect(
      createNotificationBroadcast({ kind: 'site-announcement', audience: 'ALL', title: 'Hi', message: 'Body' }, 1),
    ).rejects.toThrow(InvalidRequestError);

    vi.spyOn(settingsModule, 'isChannelEnabled').mockResolvedValue(true);

    await expect(
      createNotificationBroadcast({ kind: 'site-announcement', audience: 'ALL', title: '   ', message: 'Body' }, 1),
    ).rejects.toThrow(InvalidRequestError);

    await expect(
      createNotificationBroadcast({ kind: 'site-announcement', audience: 'ALL', title: 'Hi', message: '   ' }, 1),
    ).rejects.toThrow(InvalidRequestError);

    await expect(
      createNotificationBroadcast({ kind: 'admin-message', audience: 'USER', title: 'Hi', message: 'Body' }, 1),
    ).rejects.toThrow(InvalidRequestError);

    vi.spyOn(User, 'existsBy').mockResolvedValueOnce(false);
    await expect(
      createNotificationBroadcast(
        { kind: 'admin-message', audience: 'USER', targetUserId: 99, title: 'Hi', message: 'Body' },
        1,
      ),
    ).rejects.toThrow(NotFoundError);
  });

  it('enqueues bulk broadcasts via pg-boss when available', async () => {
    vi.spyOn(settingsModule, 'isChannelEnabled').mockResolvedValue(true);
    const created = makeBroadcast({ id: 42, audience: 'ALL' });
    vi.spyOn(NotificationBroadcast, 'create').mockReturnValueOnce(created);
    const sendSpy = vi.fn().mockResolvedValue('job-1');
    vi.spyOn(pgBossClient, 'getOptionalPgBoss').mockReturnValueOnce({ send: sendSpy } as unknown as PgBoss);

    const result = await createNotificationBroadcast(
      {
        kind: 'site-announcement',
        audience: 'ALL',
        title: 'Big news',
        message: 'Details here',
        linkUrl: '/blog',
        linkLabel: 'Open',
      },
      1,
    );

    expect(result).toBe(created);
    expect(sendSpy).toHaveBeenCalledWith(NOTIFICATION_BROADCAST_QUEUE, { broadcastId: 42 });
  });

  it('dispatches USER broadcasts immediately even when pg-boss is running', async () => {
    vi.spyOn(settingsModule, 'isChannelEnabled').mockResolvedValue(true);
    vi.spyOn(User, 'existsBy').mockResolvedValueOnce(true);
    const created = makeBroadcast({ id: 55, audience: 'USER', targetUserId: 7, kind: 'admin-message' });
    vi.spyOn(NotificationBroadcast, 'create').mockReturnValueOnce(created);
    vi.spyOn(pgBossClient, 'getOptionalPgBoss').mockReturnValueOnce({ send: vi.fn() } as unknown as PgBoss);
    vi.spyOn(NotificationBroadcast, 'findOneBy').mockResolvedValueOnce(created);
    vi.spyOn(User, 'findOne').mockResolvedValueOnce({ id: 7 } as User);

    const executeSpy = vi.fn().mockResolvedValue({});
    const qb = {
      insert: vi.fn().mockReturnThis(),
      into: vi.fn().mockReturnThis(),
      values: vi.fn().mockReturnThis(),
      execute: executeSpy,
    };
    vi.spyOn(Notification, 'createQueryBuilder').mockReturnValueOnce(qb as never);

    const res = await createNotificationBroadcast(
      { kind: 'admin-message', audience: 'USER', targetUserId: 7, title: 'DM', message: 'Hi user' },
      1,
    );

    expect(res.status).toBe('SENT');
    expect(res.recipientCount).toBe(1);
    expect(res.sentCount).toBe(1);
    expect(executeSpy).toHaveBeenCalledTimes(1);
  });

  it('handles dispatchNotificationBroadcast edge cases: not found, already SENT, PATRONS, ALL, and failure', async () => {
    vi.spyOn(NotificationBroadcast, 'findOneBy').mockResolvedValueOnce(null);
    await expect(dispatchNotificationBroadcast(999)).rejects.toThrow(NotFoundError);

    const alreadySent = makeBroadcast({ status: 'SENT' });
    vi.spyOn(NotificationBroadcast, 'findOneBy').mockResolvedValueOnce(alreadySent);
    expect(await dispatchNotificationBroadcast(10)).toBe(alreadySent);

    // PATRONS audience (empty then non-empty)
    const patronsBroadcast = makeBroadcast({ audience: 'PATRONS' });
    vi.spyOn(NotificationBroadcast, 'findOneBy').mockResolvedValueOnce(patronsBroadcast);
    const pcQb = {
      select: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      getRawMany: vi.fn().mockResolvedValue([{ userId: 3 }]),
    };
    vi.spyOn(PatreonConnection, 'createQueryBuilder').mockReturnValueOnce(pcQb as never);
    vi.spyOn(User, 'find')
      .mockResolvedValueOnce([{ id: 4 } as User])
      .mockResolvedValueOnce([{ id: 3 } as User, { id: 4 } as User]);
    const executeSpy = vi.fn().mockResolvedValue({});
    const notifQb = {
      insert: vi.fn().mockReturnThis(),
      into: vi.fn().mockReturnThis(),
      values: vi.fn().mockReturnThis(),
      execute: executeSpy,
    };
    vi.spyOn(Notification, 'createQueryBuilder').mockReturnValueOnce(notifQb as never);

    const sentPatrons = await dispatchNotificationBroadcast(10);
    expect(sentPatrons.status).toBe('SENT');
    expect(sentPatrons.recipientCount).toBe(2);
    expect(sentPatrons.sentCount).toBe(2);

    // Failure marks broadcast FAILED and rethrows
    const failingBroadcast = makeBroadcast({ audience: 'ALL' });
    vi.spyOn(NotificationBroadcast, 'findOneBy').mockResolvedValueOnce(failingBroadcast);
    vi.spyOn(User, 'find').mockRejectedValueOnce(new Error('DB down'));

    await expect(dispatchNotificationBroadcast(10)).rejects.toThrow('DB down');
    expect(failingBroadcast.status).toBe('FAILED');
    expect(failingBroadcast.error).toBe('DB down');
  });

  it('serializes NotificationBroadcast to JSON', () => {
    const row = makeBroadcast({
      targetUserId: 7,
      targetUser: { username: 'natsume' } as User,
      sentAt: new Date('2026-01-02T00:00:00Z'),
    });
    expect(toNotificationBroadcastJSON(row)).toEqual({
      id: row.publicId,
      kind: 'site-announcement',
      audience: 'ALL',
      targetUserId: 7,
      targetUsername: 'natsume',
      title: 'Hello',
      message: 'World',
      linkUrl: '/news',
      linkLabel: 'Read more',
      status: 'QUEUED',
      recipientCount: 0,
      sentCount: 0,
      error: null,
      sentAt: '2026-01-02T00:00:00.000Z',
      createdAt: '2026-01-01T00:00:00.000Z',
    });
  });

  it('registers notificationBroadcastWorker and forwards jobs', async () => {
    let handler: ((jobs: Array<{ data?: { broadcastId?: number } }>) => Promise<void>) | null = null;
    const boss = {
      work: vi.fn().mockImplementation((_queue, fn) => {
        handler = fn;
        return Promise.resolve();
      }),
    } as unknown as PgBoss;

    await registerNotificationBroadcastWorker(boss);
    expect(boss.work).toHaveBeenCalledWith(NOTIFICATION_BROADCAST_QUEUE, expect.any(Function));

    const alreadySent = makeBroadcast({ id: 77, status: 'SENT' });
    const findSpy = vi.spyOn(NotificationBroadcast, 'findOneBy').mockResolvedValueOnce(alreadySent);
    await handler!([{ data: { broadcastId: 77 } }, { data: {} }]);
    expect(findSpy).toHaveBeenCalledWith({ id: 77 });
  });
});
