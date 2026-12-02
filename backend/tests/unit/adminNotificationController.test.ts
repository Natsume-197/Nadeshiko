import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Request, Response } from 'express';
import { EmailAsset, EmailBroadcast, EmailSend, Notification, NotificationBroadcast } from '@app/models';
import { InvalidRequestError, NotFoundError } from '@app/errors';
import * as emailMailer from '@app/mailers/email';
import * as emailBroadcastSvc from '@app/services/email/broadcast';
import * as notifBroadcastSvc from '@app/services/notifications/broadcast';
import * as notifSettingsSvc from '@app/services/notifications/settings';
import {
  cancelAdminEmailBroadcast,
  createAdminEmailBroadcast,
  deleteAdminEmailBroadcast,
  estimateAdminEmailBroadcast,
  listAdminEmailBroadcasts,
  listAdminNotificationBroadcasts,
  listAdminNotificationSettings,
  previewAdminEmailTemplate,
  sendAdminEmailBroadcast,
  sendAdminNotificationBroadcast,
  serveEmailAsset,
  testAdminEmailBroadcast,
  updateAdminEmailBroadcast,
  updateAdminNotificationSetting,
  uploadAdminEmailAsset,
} from '@app/controllers/adminNotificationController';

function makeRespond() {
  const result: { status?: number; body?: unknown } = {};
  const builder = (status: number) => ({
    body: (body?: unknown) => {
      result.status = status;
      result.body = body;
      return result;
    },
  });
  return {
    result,
    respond: {
      with200: () => builder(200),
      with201: () => builder(201),
      with204: () => builder(204),
    } as never,
  };
}

function makeAdminReq(overrides: Partial<Request> = {}): Request {
  return {
    user: { id: 1, email: 'admin@test.com', username: 'admin' },
    params: {},
    ...overrides,
  } as unknown as Request;
}

describe('adminNotificationController', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('lists and updates notification settings', async () => {
    const resolved = await notifSettingsSvc.getAllNotificationSettings();
    vi.spyOn(notifSettingsSvc, 'getAllNotificationSettings').mockResolvedValueOnce(resolved);
    vi.spyOn(Notification, 'query').mockResolvedValueOnce([{ kind: 'word-available', count: 5 }]);
    vi.spyOn(EmailSend, 'query').mockResolvedValueOnce([{ kind: 'welcome', sent: 12, failed: 1 }]);

    const listRes = makeRespond();
    await listAdminNotificationSettings({} as never, listRes.respond, makeAdminReq(), {} as Response, vi.fn());
    expect(listRes.result.status).toBe(200);
    const items = (
      listRes.result.body as {
        items: Array<{ kind: string; stats7d: { siteSent: number; emailSent: number; emailFailed: number } }>;
      }
    ).items;
    expect(items.find((i) => i.kind === 'word-available')?.stats7d.siteSent).toBe(5);
    expect(items.find((i) => i.kind === 'welcome')?.stats7d).toEqual({ siteSent: 0, emailSent: 12, emailFailed: 1 });

    vi.spyOn(notifSettingsSvc, 'updateNotificationSetting').mockResolvedValueOnce({
      kind: 'welcome',
      siteEnabled: false,
      emailEnabled: false,
      params: {},
      subjectOverride: 'Hi {{username}}',
      bodyOverride: null,
      updatedAt: new Date('2026-01-01T00:00:00Z'),
      updatedBy: 1,
    });
    const updRes = makeRespond();
    await updateAdminNotificationSetting(
      { params: { kind: 'welcome' }, body: { emailEnabled: false } } as never,
      updRes.respond,
      makeAdminReq(),
      {} as Response,
      vi.fn(),
    );
    expect(updRes.result.status).toBe(200);
    expect((updRes.result.body as { emailEnabled: boolean }).emailEnabled).toBe(false);
  });

  it('previews email templates and optionally sends a test email', async () => {
    const res1 = makeRespond();
    await expect(
      previewAdminEmailTemplate(
        { params: { kind: 'unknown-kind' }, body: {} } as never,
        res1.respond,
        makeAdminReq(),
        {} as Response,
        vi.fn(),
      ),
    ).rejects.toThrow(NotFoundError);

    vi.spyOn(emailMailer, 'renderAdminTemplatePreview').mockResolvedValueOnce({
      subject: 'Welcome Natsume',
      html: '<p>Hello</p>',
    });
    const sendTestSpy = vi.spyOn(emailMailer, 'sendAdminRawTestEmail').mockResolvedValueOnce(undefined);

    const res2 = makeRespond();
    await previewAdminEmailTemplate(
      {
        params: { kind: 'welcome' },
        body: { subjectOverride: 'Welcome {{username}}', bodyOverride: 'Hi {{username}}', sendTestTo: 'me@test.com' },
      } as never,
      res2.respond,
      makeAdminReq(),
      {} as Response,
      vi.fn(),
    );
    expect(res2.result.status).toBe(200);
    expect(res2.result.body).toEqual({ subject: 'Welcome Natsume', html: '<p>Hello</p>', testSent: true });
    expect(sendTestSpy).toHaveBeenCalledWith('me@test.com', 'Welcome Natsume', '<p>Hello</p>', 'welcome');
  });

  it('lists and sends notification broadcasts', async () => {
    const row = {
      id: 1,
      publicId: '00000000-0000-4000-8000-000000000001',
      kind: 'site-announcement',
      audience: 'ALL',
      targetUserId: null,
      targetUser: null,
      title: 'Title',
      message: 'Message',
      linkUrl: null,
      linkLabel: null,
      status: 'SENT',
      recipientCount: 10,
      sentCount: 10,
      error: null,
      sentAt: new Date('2026-01-01T00:00:00Z'),
      createdAt: new Date('2026-01-01T00:00:00Z'),
    } as unknown as NotificationBroadcast;

    vi.spyOn(NotificationBroadcast, 'find').mockResolvedValueOnce([row]);
    const listRes = makeRespond();
    await listAdminNotificationBroadcasts(
      { query: { limit: 10 } } as never,
      listRes.respond,
      makeAdminReq(),
      {} as Response,
      vi.fn(),
    );
    expect(listRes.result.status).toBe(200);
    expect((listRes.result.body as { items: unknown[] }).items).toHaveLength(1);

    vi.spyOn(notifBroadcastSvc, 'createNotificationBroadcast').mockResolvedValueOnce(row);
    vi.spyOn(NotificationBroadcast, 'findOne').mockResolvedValueOnce(row);
    const sendRes = makeRespond();
    await sendAdminNotificationBroadcast(
      { body: { kind: 'site-announcement', audience: 'ALL', title: 'Title', message: 'Message' } } as never,
      sendRes.respond,
      makeAdminReq(),
      {} as Response,
      vi.fn(),
    );
    expect(sendRes.result.status).toBe(201);
  });

  it('handles email broadcast CRUD, estimate, test, send, and cancel endpoints', async () => {
    const row = {
      id: 2,
      publicId: '00000000-0000-4000-8000-000000000002',
      campaignKey: 'winter-2026',
      subject: 'Winter',
      previewText: null,
      bodyMarkdown: 'Hi',
      ctaLabel: null,
      ctaUrl: null,
      audience: 'ALL',
      audienceParams: {},
      status: 'DRAFT',
      recipientCount: 0,
      sentCount: 0,
      failedCount: 0,
      error: null,
      sentAt: null,
      createdAt: new Date('2026-01-01T00:00:00Z'),
      updatedAt: new Date('2026-01-01T00:00:00Z'),
    } as unknown as EmailBroadcast;

    vi.spyOn(EmailBroadcast, 'find').mockResolvedValueOnce([row]);
    const listRes = makeRespond();
    await listAdminEmailBroadcasts({} as never, listRes.respond, makeAdminReq(), {} as Response, vi.fn());
    expect(listRes.result.status).toBe(200);

    vi.spyOn(emailBroadcastSvc, 'estimateEmailBroadcastAudience').mockResolvedValueOnce(42);
    const estRes = makeRespond();
    await estimateAdminEmailBroadcast(
      { body: { audience: 'ALL' } } as never,
      estRes.respond,
      makeAdminReq(),
      {} as Response,
      vi.fn(),
    );
    expect(estRes.result.body).toEqual({ recipientCount: 42 });

    vi.spyOn(emailBroadcastSvc, 'createEmailBroadcast').mockResolvedValueOnce(row);
    const createRes = makeRespond();
    await createAdminEmailBroadcast(
      { body: { campaignKey: 'winter-2026', subject: 'Winter', bodyMarkdown: 'Hi', audience: 'ALL' } } as never,
      createRes.respond,
      makeAdminReq(),
      {} as Response,
      vi.fn(),
    );
    expect(createRes.result.status).toBe(201);

    vi.spyOn(emailBroadcastSvc, 'updateEmailBroadcast').mockResolvedValueOnce(row);
    const updRes = makeRespond();
    await updateAdminEmailBroadcast(
      {
        params: { broadcastId: row.publicId },
        body: {
          campaignKey: 'winter-2026',
          subject: 'Winter 2',
          previewText: 'P',
          bodyMarkdown: 'Body',
          ctaLabel: 'Go',
          ctaUrl: '/go',
          audience: 'ALL',
          audienceParams: {},
        },
      } as never,
      updRes.respond,
      makeAdminReq(),
      {} as Response,
      vi.fn(),
    );
    expect(updRes.result.status).toBe(200);

    vi.spyOn(emailBroadcastSvc, 'deleteEmailBroadcast').mockResolvedValueOnce(undefined);
    const delRes = makeRespond();
    await deleteAdminEmailBroadcast(
      { params: { broadcastId: row.publicId } } as never,
      delRes.respond,
      makeAdminReq(),
      {} as Response,
      vi.fn(),
    );
    expect(delRes.result.status).toBe(204);

    const testSpy = vi.spyOn(emailBroadcastSvc, 'sendTestEmailBroadcast').mockResolvedValueOnce(undefined);
    const testRes = makeRespond();
    await testAdminEmailBroadcast(
      { params: { broadcastId: row.publicId }, body: {} } as never,
      testRes.respond,
      makeAdminReq(),
      {} as Response,
      vi.fn(),
    );
    expect(testRes.result.status).toBe(204);
    expect(testSpy).toHaveBeenCalledWith(row.publicId, 'admin@test.com');

    vi.spyOn(emailBroadcastSvc, 'launchEmailBroadcast').mockResolvedValueOnce({
      ...row,
      status: 'SENDING',
    } as EmailBroadcast);
    const launchRes = makeRespond();
    await sendAdminEmailBroadcast(
      { params: { broadcastId: row.publicId } } as never,
      launchRes.respond,
      makeAdminReq(),
      {} as Response,
      vi.fn(),
    );
    expect(launchRes.result.status).toBe(200);

    vi.spyOn(emailBroadcastSvc, 'cancelEmailBroadcast').mockResolvedValueOnce({
      ...row,
      status: 'CANCELLED',
    } as EmailBroadcast);
    const cancelRes = makeRespond();
    await cancelAdminEmailBroadcast(
      { params: { broadcastId: row.publicId } } as never,
      cancelRes.respond,
      makeAdminReq(),
      {} as Response,
      vi.fn(),
    );
    expect(cancelRes.result.status).toBe(200);
  });

  it('uploads and serves email assets with validation', async () => {
    const badRes = makeRespond();
    await expect(
      uploadAdminEmailAsset(
        { body: { dataUrl: 'not-a-data-url' } } as never,
        badRes.respond,
        makeAdminReq(),
        {} as Response,
        vi.fn(),
      ),
    ).rejects.toThrow(InvalidRequestError);

    await expect(
      uploadAdminEmailAsset(
        { body: { dataUrl: 'data:image/svg+xml;base64,PHN2Zz4=' } } as never,
        badRes.respond,
        makeAdminReq(),
        {} as Response,
        vi.fn(),
      ),
    ).rejects.toThrow(InvalidRequestError);

    const savedAsset = {
      publicId: '11111111-1111-4111-8111-111111111111',
      mimeType: 'image/png',
      data: Buffer.from('pngbytes'),
      byteSize: 8,
      save: vi.fn().mockImplementation(function (this: EmailAsset) {
        return Promise.resolve(this);
      }),
    } as unknown as EmailAsset;
    vi.spyOn(EmailAsset, 'create').mockReturnValueOnce(savedAsset);

    const okRes = makeRespond();
    await uploadAdminEmailAsset(
      { body: { dataUrl: `data:image/png;base64,${Buffer.from('pngbytes').toString('base64')}` } } as never,
      okRes.respond,
      makeAdminReq(),
      {} as Response,
      vi.fn(),
    );
    expect(okRes.result.status).toBe(201);
    expect(okRes.result.body).toEqual({
      id: savedAsset.publicId,
      url: `/v1/email/assets/${savedAsset.publicId}`,
      mimeType: 'image/png',
      byteSize: 8,
    });

    // serveEmailAsset: invalid UUID -> 404
    const makeExpressRes = () => {
      const headers: Record<string, string> = {};
      return {
        statusCode: 200,
        headers,
        sent: undefined as unknown,
        status: vi.fn().mockImplementation(function (this: { statusCode: number }, code: number) {
          this.statusCode = code;
          return this;
        }),
        end: vi.fn(),
        setHeader: vi.fn().mockImplementation((k: string, v: string) => {
          headers[k] = v;
        }),
        send: vi.fn().mockImplementation(function (this: { sent: unknown }, data: unknown) {
          this.sent = data;
          return this;
        }),
      };
    };

    const resInvalid = makeExpressRes();
    await serveEmailAsset(
      { params: { assetId: 'bad-id' } } as unknown as Request,
      resInvalid as unknown as Response,
      vi.fn(),
    );
    expect(resInvalid.status).toHaveBeenCalledWith(404);

    vi.spyOn(EmailAsset, 'findOneBy').mockResolvedValueOnce(null);
    const resMissing = makeExpressRes();
    await serveEmailAsset(
      { params: { assetId: '11111111-1111-4111-8111-111111111111' } } as unknown as Request,
      resMissing as unknown as Response,
      vi.fn(),
    );
    expect(resMissing.status).toHaveBeenCalledWith(404);

    vi.spyOn(EmailAsset, 'findOneBy').mockResolvedValueOnce(savedAsset);
    const resFound = makeExpressRes();
    await serveEmailAsset(
      { params: { assetId: '11111111-1111-4111-8111-111111111111' } } as unknown as Request,
      resFound as unknown as Response,
      vi.fn(),
    );
    expect(resFound.headers['Content-Type']).toBe('image/png');
    expect(resFound.headers['Cross-Origin-Resource-Policy']).toBe('cross-origin');
    expect(resFound.sent).toEqual(savedAsset.data);
  });
});
