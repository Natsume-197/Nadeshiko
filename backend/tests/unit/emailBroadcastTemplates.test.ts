import { afterEach, describe, expect, it, vi } from 'vitest';
import { Notification } from '@app/models';
import * as settingsModule from '@app/services/notifications/settings';
import { buildBroadcastEmail } from '@app/mailers/emailTemplates';
import { renderAdminTemplatePreview } from '@app/mailers/email';
import { acceptsSiteNotifications, notify, toNotificationJSON } from '@app/services/notifications/notify';

describe('broadcast email templates, admin template previews, and notification grouping', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('builds broadcast emails with username substitution and relative vs absolute CTA URLs', async () => {
    const relative = await buildBroadcastEmail({
      subject: 'Hello {{username}}',
      previewText: 'Just for {{username}}',
      bodyMarkdown: 'Welcome back, **{{username}}**!',
      ctaLabel: 'Open search',
      ctaUrl: '/search',
      username: 'Natsume',
      campaign: 'spring-2026',
      unsubscribeUrl: 'https://nadeshiko.co/unsubscribe',
    });
    expect(relative.subject).toBe('Hello Natsume');
    expect(relative.html).toContain('Natsume');
    expect(relative.html).toContain('Open search');
    expect(relative.html).toContain('utm_campaign=spring-2026');

    const absolute = await buildBroadcastEmail({
      subject: 'News for {{username}}',
      bodyMarkdown: 'Body text',
      ctaUrl: 'https://example.com/post',
      campaign: 'spring-2026',
      unsubscribeUrl: 'https://nadeshiko.co/unsubscribe',
    });
    expect(absolute.subject).toBe('News for there');
    expect(absolute.html).toContain('https://example.com/post');
  });

  it('renders admin template previews across registry kinds', async () => {
    vi.spyOn(settingsModule, 'getNotificationSetting').mockResolvedValue({
      kind: 'welcome',
      siteEnabled: false,
      emailEnabled: true,
      params: {},
      subjectOverride: null,
      bodyOverride: null,
      updatedAt: null,
      updatedBy: null,
    });

    const kinds = [
      'welcome',
      'feedback-ask',
      'dormant-30',
      'request-update',
      'word-available',
      'study-reminder',
      'broadcast',
    ];
    for (const kind of kinds) {
      const preview = await renderAdminTemplatePreview(kind, {
        subject: kind === 'welcome' ? 'Hi {{username}}' : 'Custom {{username}}',
        body: kind === 'broadcast' ? 'Hello **{{username}}**' : undefined,
      });
      expect(preview.subject.length).toBeGreaterThan(0);
      expect(preview.html).toContain('<html');
    }
  });

  it('folds grouped unread notifications in notify() and pins unread official notices', async () => {
    expect(acceptsSiteNotifications({ siteNotifications: { words: false } }, null)).toBe(true);
    expect(acceptsSiteNotifications({ siteNotifications: { words: false } }, 'words')).toBe(false);

    vi.spyOn(settingsModule, 'isChannelEnabled').mockResolvedValue(true);

    // First grouped notification creates a new row
    const createdNotif = {
      save: vi.fn().mockResolvedValue(undefined),
    } as unknown as Notification;
    vi.spyOn(Notification, 'findOne').mockResolvedValueOnce(null);
    const createSpy = vi.spyOn(Notification, 'create').mockReturnValueOnce(createdNotif);

    await notify({ id: 1, preferences: {} }, 'word-available', { word: '猫' }, undefined, {
      groupKey: 'word-available:day',
      buildPayload: (count) => ({ count }),
    });
    expect(createSpy).toHaveBeenCalledWith(
      expect.objectContaining({ groupKey: 'word-available:day', groupCount: 1, payload: { count: 1 } }),
    );

    // Second grouped notification folds into existing unread row
    const existing = {
      groupCount: 1,
      payload: { count: 1 },
      createdAt: new Date('2026-01-01T00:00:00Z'),
      save: vi.fn().mockResolvedValue(undefined),
    } as unknown as Notification;
    vi.spyOn(Notification, 'findOne').mockResolvedValueOnce(existing);

    await notify({ id: 1, preferences: {} }, 'word-available', { word: '犬' }, undefined, {
      groupKey: 'word-available:day',
      buildPayload: (count) => ({ count }),
    });
    expect(existing.groupCount).toBe(2);
    expect(existing.payload).toEqual({ count: 2 });
    expect(existing.save).toHaveBeenCalledTimes(1);

    // toNotificationJSON pins unread official notices
    const official = toNotificationJSON({
      publicId: 'uuid-1',
      kind: 'site-announcement',
      payload: { title: 'Hi' },
      readAt: null,
      groupCount: 1,
      createdAt: new Date('2026-01-01T00:00:00Z'),
    } as unknown as Notification);
    expect(official.pinned).toBe(true);
    expect(official.read).toBe(false);
  });
});
