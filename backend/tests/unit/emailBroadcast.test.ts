import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PgBoss } from 'pg-boss';
import { EmailBroadcast, EmailSend, PatreonConnection, User } from '@app/models';
import { DuplicateKeyError, InvalidRequestError, NotFoundError } from '@app/errors';
import * as emailMailer from '@app/mailers/email';
import * as emailTemplates from '@app/mailers/emailTemplates';
import * as settingsModule from '@app/services/notifications/settings';
import * as pgBossClient from '@app/workers/pgBossClient';
import { EMAIL_BROADCAST_QUEUE } from '@app/workers/queueNames';
import {
  cancelEmailBroadcast,
  createEmailBroadcast,
  deleteEmailBroadcast,
  dispatchEmailBroadcast,
  estimateEmailBroadcastAudience,
  launchEmailBroadcast,
  sendTestEmailBroadcast,
  toEmailBroadcastJSON,
  updateEmailBroadcast,
} from '@app/services/email/broadcast';
import { registerEmailBroadcastWorker } from '@app/workers/emailBroadcastWorker';

function makeEmailBroadcast(overrides: Partial<EmailBroadcast> = {}): EmailBroadcast {
  return {
    id: 20,
    publicId: '00000000-0000-4000-8000-000000000020',
    campaignKey: 'spring-update',
    subject: 'Spring Update',
    previewText: 'What is new',
    bodyMarkdown: 'Hello {{username}}',
    ctaLabel: 'Explore',
    ctaUrl: '/search',
    audience: 'ALL_OPTED_IN',
    audienceParams: {},
    status: 'DRAFT',
    recipientCount: 0,
    sentCount: 0,
    failedCount: 0,
    error: null,
    sentAt: null,
    createdBy: 1,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-01T00:00:00Z'),
    save: vi.fn().mockImplementation(function (this: EmailBroadcast) {
      return Promise.resolve(this);
    }),
    remove: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  } as unknown as EmailBroadcast;
}

function mockUserQueryBuilder(users: Array<Pick<User, 'id' | 'username' | 'email' | 'preferences'>>) {
  const qb = {
    select: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    andWhere: vi.fn().mockReturnThis(),
    orderBy: vi.fn().mockReturnThis(),
    getMany: vi.fn().mockResolvedValue(users),
  };
  vi.spyOn(User, 'createQueryBuilder').mockReturnValue(qb as never);
  return qb;
}

describe('email/broadcast service & worker', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('estimates audience across ALL, SPECIFIC_USERS, PATRONS, and ACTIVE_DAYS with opt-out filtering', async () => {
    const users = [
      { id: 1, username: 'a', email: 'a@test.com', preferences: {} },
      { id: 2, username: 'b', email: 'b@test.com', preferences: { productEmails: { enabled: true, updates: false } } },
    ] as User[];

    mockUserQueryBuilder(users);
    expect(await estimateEmailBroadcastAudience('ALL_OPTED_IN')).toBe(1);

    // SPECIFIC_USERS with empty ids short-circuits
    expect(await estimateEmailBroadcastAudience('SPECIFIC_USERS', { userIds: [] })).toBe(0);

    const specificQb = mockUserQueryBuilder([users[0]!]);
    expect(await estimateEmailBroadcastAudience('SPECIFIC_USERS', { userIds: [1, -2] })).toBe(1);
    expect(specificQb.andWhere).toHaveBeenCalledWith('u.id IN (:...ids)', { ids: [1] });

    // PATRONS empty and non-empty
    const pcQb = {
      select: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      getRawMany: vi
        .fn()
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ userId: 1 }]),
    };
    vi.spyOn(PatreonConnection, 'createQueryBuilder').mockReturnValue(pcQb as never);
    vi.spyOn(User, 'find').mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    expect(await estimateEmailBroadcastAudience('PATRONS')).toBe(0);

    mockUserQueryBuilder([users[0]!]);
    expect(await estimateEmailBroadcastAudience('PATRONS')).toBe(1);

    // ACTIVE_DAYS
    const activeQb = mockUserQueryBuilder([users[0]!]);
    expect(await estimateEmailBroadcastAudience('ACTIVE_DAYS', { activeDays: 30 })).toBe(1);
    expect(activeQb.andWhere).toHaveBeenCalledWith(expect.stringContaining('make_interval'), { days: 30 });
  });

  it('creates, updates, and deletes draft email broadcasts with validation', async () => {
    await expect(
      createEmailBroadcast({ campaignKey: '!!!', subject: 'Hi', bodyMarkdown: 'Body', audience: 'ALL_OPTED_IN' }, 1),
    ).rejects.toThrow(InvalidRequestError);
    await expect(
      createEmailBroadcast({ campaignKey: 'ok', subject: ' ', bodyMarkdown: 'Body', audience: 'ALL_OPTED_IN' }, 1),
    ).rejects.toThrow(InvalidRequestError);
    await expect(
      createEmailBroadcast({ campaignKey: 'ok', subject: 'Hi', bodyMarkdown: ' ', audience: 'ALL_OPTED_IN' }, 1),
    ).rejects.toThrow(InvalidRequestError);
    await expect(
      createEmailBroadcast(
        {
          campaignKey: 'ok',
          subject: 'Hi',
          bodyMarkdown: 'Body',
          audience: 'ALL_OPTED_IN',
          ctaUrl: 'http://insecure.com',
        },
        1,
      ),
    ).rejects.toThrow(InvalidRequestError);

    const created = makeEmailBroadcast();
    vi.spyOn(EmailBroadcast, 'create').mockReturnValueOnce(created);
    const saved = await createEmailBroadcast(
      {
        campaignKey: ' Spring Update! ',
        subject: 'Spring Update',
        previewText: 'Preview',
        bodyMarkdown: 'Hello',
        ctaLabel: 'Go',
        ctaUrl: 'https://nadeshiko.co/blog',
        audience: 'ALL_OPTED_IN',
      },
      1,
    );
    expect(saved).toBe(created);

    // Duplicate key error
    const dupRow = makeEmailBroadcast({
      save: vi.fn().mockRejectedValue({ code: '23505' }),
    });
    vi.spyOn(EmailBroadcast, 'create').mockReturnValueOnce(dupRow);
    await expect(
      createEmailBroadcast(
        { campaignKey: 'spring-update', subject: 'Hi', bodyMarkdown: 'Body', audience: 'ALL_OPTED_IN' },
        1,
      ),
    ).rejects.toThrow(DuplicateKeyError);

    // Update errors & success
    vi.spyOn(EmailBroadcast, 'findOneBy').mockResolvedValueOnce(null);
    await expect(updateEmailBroadcast('missing', { subject: 'New' })).rejects.toThrow(NotFoundError);

    vi.spyOn(EmailBroadcast, 'findOneBy').mockResolvedValueOnce(makeEmailBroadcast({ status: 'SENT' }));
    await expect(updateEmailBroadcast('sent-id', { subject: 'New' })).rejects.toThrow(InvalidRequestError);

    const draft = makeEmailBroadcast();
    vi.spyOn(EmailBroadcast, 'findOneBy').mockResolvedValueOnce(draft);
    const updated = await updateEmailBroadcast(draft.publicId, {
      campaignKey: 'new-key',
      subject: 'Updated Subject',
      previewText: 'New preview',
      bodyMarkdown: 'New body',
      ctaLabel: 'Click',
      ctaUrl: '/new',
      audience: 'PATRONS',
      audienceParams: {},
    });
    expect(updated.campaignKey).toBe('new-key');
    expect(updated.subject).toBe('Updated Subject');
    expect(updated.audience).toBe('PATRONS');

    // Delete errors & success
    vi.spyOn(EmailBroadcast, 'findOneBy').mockResolvedValueOnce(null);
    await expect(deleteEmailBroadcast('missing')).rejects.toThrow(NotFoundError);

    vi.spyOn(EmailBroadcast, 'findOneBy').mockResolvedValueOnce(makeEmailBroadcast({ status: 'SENDING' }));
    await expect(deleteEmailBroadcast('sending-id')).rejects.toThrow(InvalidRequestError);

    const deletable = makeEmailBroadcast();
    vi.spyOn(EmailBroadcast, 'findOneBy').mockResolvedValueOnce(deletable);
    await deleteEmailBroadcast(deletable.publicId);
    expect(deletable.remove).toHaveBeenCalledTimes(1);
  });

  it('sends test email and launches or cancels broadcasts', async () => {
    vi.spyOn(EmailBroadcast, 'findOneBy').mockResolvedValueOnce(null);
    await expect(sendTestEmailBroadcast('missing', 'admin@test.com')).rejects.toThrow(NotFoundError);

    const row = makeEmailBroadcast();
    vi.spyOn(EmailBroadcast, 'findOneBy').mockResolvedValueOnce(row);
    vi.spyOn(emailTemplates, 'buildBroadcastEmail').mockResolvedValueOnce({ subject: 'Sub', html: '<p>Hi</p>' });
    const rawTestSpy = vi.spyOn(emailMailer, 'sendAdminRawTestEmail').mockResolvedValueOnce(undefined);
    await sendTestEmailBroadcast(row.publicId, 'admin@test.com');
    expect(rawTestSpy).toHaveBeenCalledWith('admin@test.com', 'Sub', '<p>Hi</p>', 'broadcast');

    // Launch disabled
    vi.spyOn(settingsModule, 'isChannelEnabled').mockResolvedValueOnce(false);
    await expect(launchEmailBroadcast(row.publicId)).rejects.toThrow(InvalidRequestError);

    // Launch enqueues via pg-boss
    vi.spyOn(settingsModule, 'isChannelEnabled').mockResolvedValue(true);
    vi.spyOn(EmailBroadcast, 'findOneBy').mockResolvedValueOnce(row);
    mockUserQueryBuilder([{ id: 1, username: 'a', email: 'a@test.com', preferences: {} } as User]);
    const sendSpy = vi.fn().mockResolvedValue('job-1');
    vi.spyOn(pgBossClient, 'getOptionalPgBoss').mockReturnValueOnce({ send: sendSpy } as unknown as PgBoss);

    const launched = await launchEmailBroadcast(row.publicId);
    expect(launched.status).toBe('SENDING');
    expect(launched.recipientCount).toBe(1);
    expect(sendSpy).toHaveBeenCalledWith(EMAIL_BROADCAST_QUEUE, { broadcastId: row.id });

    // Cancel
    vi.spyOn(EmailBroadcast, 'findOneBy').mockResolvedValueOnce(makeEmailBroadcast({ status: 'DRAFT' }));
    await expect(cancelEmailBroadcast('draft')).rejects.toThrow(InvalidRequestError);

    const sendingRow = makeEmailBroadcast({ status: 'SENDING' });
    vi.spyOn(EmailBroadcast, 'findOneBy').mockResolvedValueOnce(sendingRow);
    const cancelled = await cancelEmailBroadcast(sendingRow.publicId);
    expect(cancelled.status).toBe('CANCELLED');
  });

  it('dispatches email broadcasts: skips alreadySent, handles mid-flight cancel, kill-switch, and happy path', async () => {
    vi.spyOn(EmailBroadcast, 'findOneBy').mockResolvedValueOnce(null);
    await expect(dispatchEmailBroadcast(999)).rejects.toThrow(NotFoundError);

    const sentRow = makeEmailBroadcast({ status: 'SENT' });
    vi.spyOn(EmailBroadcast, 'findOneBy').mockResolvedValueOnce(sentRow);
    expect(await dispatchEmailBroadcast(20)).toBe(sentRow);

    // Happy path with alreadySent skip
    const row = makeEmailBroadcast({ status: 'SENDING' });
    vi.spyOn(EmailBroadcast, 'findOneBy').mockResolvedValueOnce(row);
    vi.spyOn(settingsModule, 'getNotificationParams').mockResolvedValue({
      emailsPerSec: 10000,
      errorCircuitBreakerPct: 50,
    });
    mockUserQueryBuilder([
      { id: 1, username: 'already', email: 'a@test.com', preferences: {} } as User,
      { id: 2, username: 'fresh', email: 'b@test.com', preferences: {} } as User,
    ]);
    vi.spyOn(EmailSend, 'find').mockResolvedValueOnce([{ userId: 1 } as EmailSend]);
    vi.spyOn(EmailBroadcast, 'findOne').mockResolvedValueOnce({ id: row.id, status: 'SENDING' } as EmailBroadcast);
    vi.spyOn(settingsModule, 'isChannelEnabled').mockResolvedValueOnce(true);
    const sendBroadcastSpy = vi.spyOn(emailMailer, 'sendBroadcastEmail').mockResolvedValueOnce(undefined);

    const done = await dispatchEmailBroadcast(row.id);
    expect(done.status).toBe('SENT');
    expect(done.sentCount).toBe(1);
    expect(sendBroadcastSpy).toHaveBeenCalledTimes(1);

    // Mid-flight cancel
    const cancelRow = makeEmailBroadcast({ status: 'SENDING' });
    vi.spyOn(EmailBroadcast, 'findOneBy')
      .mockResolvedValueOnce(cancelRow)
      .mockResolvedValueOnce({ ...cancelRow, status: 'CANCELLED' } as EmailBroadcast);
    mockUserQueryBuilder([{ id: 3, username: 'u', email: 'u@test.com', preferences: {} } as User]);
    vi.spyOn(EmailSend, 'find').mockResolvedValueOnce([]);
    vi.spyOn(EmailBroadcast, 'findOne').mockResolvedValueOnce({
      id: cancelRow.id,
      status: 'CANCELLED',
    } as EmailBroadcast);

    const cancelledRes = await dispatchEmailBroadcast(cancelRow.id);
    expect(cancelledRes.status).toBe('CANCELLED');

    // Mid-flight kill-switch
    const pausedRow = makeEmailBroadcast({ status: 'SENDING' });
    vi.spyOn(EmailBroadcast, 'findOneBy').mockResolvedValueOnce(pausedRow);
    mockUserQueryBuilder([{ id: 4, username: 'u4', email: 'u4@test.com', preferences: {} } as User]);
    vi.spyOn(EmailSend, 'find').mockResolvedValueOnce([]);
    vi.spyOn(EmailBroadcast, 'findOne').mockResolvedValueOnce({
      id: pausedRow.id,
      status: 'SENDING',
    } as EmailBroadcast);
    vi.spyOn(settingsModule, 'isChannelEnabled').mockResolvedValueOnce(false);

    const pausedRes = await dispatchEmailBroadcast(pausedRow.id);
    expect(pausedRes.status).toBe('FAILED');
    expect(pausedRes.error).toMatch(/Paused/);
  });

  it('serializes EmailBroadcast to JSON and registers emailBroadcastWorker', async () => {
    const row = makeEmailBroadcast({ sentAt: new Date('2026-01-03T00:00:00Z') });
    expect(toEmailBroadcastJSON(row)).toMatchObject({
      id: row.publicId,
      campaignKey: 'spring-update',
      sentAt: '2026-01-03T00:00:00.000Z',
    });

    let handler: ((jobs: Array<{ data?: { broadcastId?: number } }>) => Promise<void>) | null = null;
    const boss = {
      work: vi.fn().mockImplementation((_queue, fn) => {
        handler = fn;
        return Promise.resolve();
      }),
    } as unknown as PgBoss;

    await registerEmailBroadcastWorker(boss);
    expect(boss.work).toHaveBeenCalledWith(EMAIL_BROADCAST_QUEUE, expect.any(Function));

    const alreadySent = makeEmailBroadcast({ id: 88, status: 'SENT' });
    const findSpy = vi.spyOn(EmailBroadcast, 'findOneBy').mockResolvedValueOnce(alreadySent);
    await handler!([{ data: { broadcastId: 88 } }, { data: {} }]);
    expect(findSpy).toHaveBeenCalledWith({ id: 88 });
  });
});
