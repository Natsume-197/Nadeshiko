import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NotificationSetting } from '@app/models';
import { InvalidRequestError, NotFoundError } from '@app/errors';
import { NOTIFICATION_REGISTRY } from '@app/services/notifications/registry';
import {
  extractPlaceholders,
  getAllNotificationSettings,
  getNotificationParams,
  getNotificationSetting,
  invalidateNotificationSettingsCache,
  isChannelEnabled,
  readDefaultCopyMarkdown,
  updateNotificationSetting,
  validateTemplateVariables,
} from '@app/services/notifications/settings';

function makeSettingRow(overrides: Partial<NotificationSetting> = {}): NotificationSetting {
  return {
    kind: 'welcome',
    siteEnabled: false,
    emailEnabled: true,
    params: {},
    subjectOverride: null,
    bodyOverride: null,
    updatedBy: null,
    updatedAt: new Date('2026-01-01T00:00:00Z'),
    save: vi.fn().mockImplementation(function (this: NotificationSetting) {
      return Promise.resolve(this);
    }),
    ...overrides,
  } as unknown as NotificationSetting;
}

describe('notifications/settings service', () => {
  beforeEach(() => {
    invalidateNotificationSettingsCache();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    invalidateNotificationSettingsCache();
  });

  it('caches NotificationSetting rows until invalidated and falls back on DB error', async () => {
    const findSpy = vi.spyOn(NotificationSetting, 'find').mockResolvedValueOnce([
      makeSettingRow({
        kind: 'welcome',
        emailEnabled: false,
        subjectOverride: 'Custom {{username}}',
        bodyOverride: 'Hi {{username}}',
      }),
    ]);

    const first = await getNotificationSetting('welcome');
    expect(first.emailEnabled).toBe(false);
    expect(first.siteEnabled).toBe(false);
    expect(first.subjectOverride).toBe('Custom {{username}}');
    expect(first.bodyOverride).toBe('Hi {{username}}');

    // Cached second call does not query DB again
    const second = await getNotificationSetting('welcome');
    expect(second.emailEnabled).toBe(false);
    expect(findSpy).toHaveBeenCalledTimes(1);

    // Invalidating clears the cache; DB failure falls back to code defaults cleanly
    invalidateNotificationSettingsCache();
    findSpy.mockRejectedValueOnce(new Error('relation does not exist'));
    const fallback = await getNotificationSetting('welcome');
    expect(fallback.emailEnabled).toBe(NOTIFICATION_REGISTRY.welcome.defaultEmailEnabled);
    expect(fallback.subjectOverride).toBeNull();
    expect(findSpy).toHaveBeenCalledTimes(2);
  });

  it('resolves all registry kinds, enforces alwaysEnabled, and falls back on invalid stored params', async () => {
    vi.spyOn(NotificationSetting, 'find').mockResolvedValueOnce([
      makeSettingRow({ kind: 'magic-link', emailEnabled: false }),
      makeSettingRow({ kind: 'broadcast', params: { emailsPerSec: -999 } }),
      makeSettingRow({ kind: 'site-announcement', siteEnabled: false, subjectOverride: 'Ignored' }),
    ]);

    const all = await getAllNotificationSettings();
    const byKind = new Map(all.map((s) => [s.kind, s]));

    expect(byKind.get('magic-link')?.emailEnabled).toBe(true);
    expect(byKind.get('broadcast')?.params).toEqual(NOTIFICATION_REGISTRY.broadcast.defaultParams);
    expect(byKind.get('site-announcement')?.siteEnabled).toBe(false);
    expect(byKind.get('site-announcement')?.subjectOverride).toBeNull();
  });

  it('checks channel enablement and returns typed params', async () => {
    vi.spyOn(NotificationSetting, 'find').mockResolvedValue([
      makeSettingRow({ kind: 'word-available', siteEnabled: false, emailEnabled: true }),
      makeSettingRow({ kind: 'broadcast', params: { emailsPerSec: 10, errorCircuitBreakerPct: 12 } }),
    ]);

    expect(await isChannelEnabled('magic-link', 'email')).toBe(true);
    expect(await isChannelEnabled('magic-link', 'site')).toBe(false);
    expect(await isChannelEnabled('word-available', 'site')).toBe(false);
    expect(await isChannelEnabled('word-available', 'email')).toBe(true);

    const params = await getNotificationParams<{ emailsPerSec: number; errorCircuitBreakerPct: number }>('broadcast');
    expect(params).toEqual({ emailsPerSec: 10, errorCircuitBreakerPct: 12 });
  });

  it('validates placeholders including unknown and required template variables', () => {
    expect(extractPlaceholders('Hi {{username}} {{#cond}}{{senderName}}{{/cond}} {{username}}')).toEqual([
      'username',
      'senderName',
    ]);

    const withRequired = {
      ...NOTIFICATION_REGISTRY.welcome,
      allowedVariables: ['username', 'senderName'],
      requiredVariables: ['username'],
    };
    expect(() => validateTemplateVariables(withRequired, 'Hello {{username}}')).not.toThrow();
    expect(() => validateTemplateVariables(withRequired, 'Hello {{senderName}}')).toThrow(
      /Required template variable \{\{username\}\}/,
    );

    const noAllowed = { ...NOTIFICATION_REGISTRY.welcome, allowedVariables: [] };
    expect(() => validateTemplateVariables(noAllowed, 'Hi {{nope}}')).toThrow(/Allowed: none/);
  });

  it('reads default copy markdown from mailers/copy', async () => {
    const md = await readDefaultCopyMarkdown('welcome');
    expect(md.length).toBeGreaterThan(0);
  });

  it('updateNotificationSetting rejects unknown kinds and disabling transactional kinds', async () => {
    await expect(updateNotificationSetting('non-existent-kind', {}, 1)).rejects.toThrow(NotFoundError);
    await expect(updateNotificationSetting('magic-link', { emailEnabled: false }, 1)).rejects.toThrow(
      InvalidRequestError,
    );
  });

  it('updateNotificationSetting creates a row, updates toggles/params/template, and resets them', async () => {
    const createdRow = makeSettingRow({ kind: 'welcome', emailEnabled: true, params: {} });
    vi.spyOn(NotificationSetting, 'findOneBy').mockResolvedValueOnce(null);
    vi.spyOn(NotificationSetting, 'create').mockReturnValueOnce(createdRow);

    const updated = await updateNotificationSetting(
      'welcome',
      {
        emailEnabled: false,
        subjectOverride: '  Welcome {{username}}!  ',
        bodyOverride: '  Hello {{username}} from {{senderName}}  ',
      },
      42,
    );

    expect(createdRow.save).toHaveBeenCalledTimes(1);
    expect(updated.emailEnabled).toBe(false);
    expect(updated.subjectOverride).toBe('Welcome {{username}}!');
    expect(updated.bodyOverride).toBe('Hello {{username}} from {{senderName}}');
    expect(updated.updatedBy).toBe(42);

    // Resetting params and template
    const broadcastRow = makeSettingRow({
      kind: 'broadcast',
      emailEnabled: true,
      params: { emailsPerSec: 10 },
      subjectOverride: 'Old',
      bodyOverride: 'Old body',
    });
    vi.spyOn(NotificationSetting, 'findOneBy').mockResolvedValueOnce(broadcastRow);

    const reset = await updateNotificationSetting('broadcast', { resetParams: true, resetTemplate: true }, 7);
    expect(broadcastRow.params).toEqual({});
    expect(broadcastRow.subjectOverride).toBeNull();
    expect(broadcastRow.bodyOverride).toBeNull();
    expect(reset.params).toEqual(NOTIFICATION_REGISTRY.broadcast.defaultParams);
  });

  it('updateNotificationSetting validates params and rejects template edits on non-editable kinds', async () => {
    const broadcastRow = makeSettingRow({ kind: 'broadcast', params: {} });
    vi.spyOn(NotificationSetting, 'findOneBy').mockResolvedValue(broadcastRow);

    await expect(updateNotificationSetting('broadcast', { params: { emailsPerSec: -5 } }, 1)).rejects.toThrow(
      InvalidRequestError,
    );

    const validParams = await updateNotificationSetting(
      'broadcast',
      { params: { emailsPerSec: 8, errorCircuitBreakerPct: 10 } },
      1,
    );
    expect(validParams.params).toEqual({ emailsPerSec: 8, errorCircuitBreakerPct: 10 });

    const nonEditableRow = makeSettingRow({ kind: 'site-announcement', siteEnabled: true });
    vi.spyOn(NotificationSetting, 'findOneBy').mockResolvedValue(nonEditableRow);

    await expect(updateNotificationSetting('site-announcement', { subjectOverride: 'Nope' }, 1)).rejects.toThrow(
      InvalidRequestError,
    );

    await expect(updateNotificationSetting('site-announcement', { bodyOverride: 'Nope' }, 1)).rejects.toThrow(
      InvalidRequestError,
    );

    const toggled = await updateNotificationSetting('site-announcement', { siteEnabled: false }, 1);
    expect(toggled.siteEnabled).toBe(false);
  });
});
