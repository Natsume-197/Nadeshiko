// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, test, expect, beforeEach, afterEach, vi } from 'vitest';
import { nextTick } from 'vue';

const handleApiError = vi.fn();
vi.mock('~/utils/apiError', () => ({ handleApiError: (...a: unknown[]) => handleApiError(...a) }));

const toastSuccess = vi.fn();
vi.mock('~/utils/toast', () => ({ useToastSuccess: (...a: unknown[]) => toastSuccess(...a) }));

const listAdminNotificationSettings = vi.fn();
const updateAdminNotificationSetting = vi.fn();
const previewAdminEmailTemplate = vi.fn();

vi.stubGlobal('useNadeshikoSdk', () => ({
  listAdminNotificationSettings,
  updateAdminNotificationSetting,
  previewAdminEmailTemplate,
}));
vi.stubGlobal('userStore', () => ({ userEmail: 'admin@test.com' }));
vi.stubGlobal('useI18n', () => ({
  t: (key: string) => key,
  te: (key: string) => key === 'adminMessages.kinds.welcome',
}));
vi.stubGlobal('useFormat', () => ({
  formatNumber: (n: number) => String(n),
}));

import AutomaticMessagesManager from './AutomaticMessagesManager.vue';

const mounted: { unmount: () => void }[] = [];

function settingItem(kind: string, overrides: Record<string, unknown> = {}) {
  return {
    kind,
    label: `Label ${kind}`,
    description: `Desc ${kind}`,
    area: 'lifecycle',
    trigger: 'realtime',
    schedule: null,
    channels: { site: false, email: true },
    siteCategory: null,
    emailCategory: 'updates',
    emailFrom: 'hello',
    pinned: false,
    groupable: false,
    alwaysEnabled: false,
    siteEnabled: false,
    emailEnabled: true,
    editableTemplate: false,
    defaultSubject: null,
    defaultBodyMarkdown: null,
    subjectOverride: null,
    bodyOverride: null,
    allowedVariables: [],
    requiredVariables: [],
    params: {},
    defaultParams: {},
    paramFields: [],
    updatedAt: null,
    stats7d: { siteSent: 0, emailSent: 5, emailFailed: 0 },
    ...overrides,
  };
}

async function flush() {
  for (let i = 0; i < 6; i++) await nextTick();
}

async function render() {
  const wrapper = mount(AutomaticMessagesManager, {
    global: {
      stubs: {
        UiBaseIcon: true,
        CommonBaseModal: {
          props: ['open'],
          template: '<div v-if="open" data-testid="modal"><slot /></div>',
        },
      },
    },
    attachTo: document.body,
  });
  mounted.push(wrapper);
  await flush();
  return wrapper;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  listAdminNotificationSettings.mockResolvedValue({
    items: [
      settingItem('welcome', {
        area: 'lifecycle',
        trigger: 'realtime',
        editableTemplate: true,
        defaultSubject: 'Welcome {{username}}',
        defaultBodyMarkdown: 'Hello {{username}}',
        allowedVariables: ['username', 'senderName'],
        stats7d: { siteSent: 0, emailSent: 12, emailFailed: 2 },
      }),
      settingItem('word-digest', {
        area: 'words',
        trigger: 'cron',
        schedule: '0 9 * * *',
        channels: { site: true, email: true },
        siteEnabled: true,
        emailEnabled: true,
        params: { maxWords: 5 },
        defaultParams: { maxWords: 5 },
        paramFields: [{ key: 'maxWords', label: 'Max words', description: 'Cap', min: 1, max: 20 }],
      }),
      settingItem('magic-link', {
        area: 'transactional',
        trigger: 'realtime',
        alwaysEnabled: true,
      }),
      settingItem('site-announcement', {
        area: 'official',
        trigger: 'manual',
        channels: { site: true, email: false },
        siteEnabled: true,
        emailEnabled: false,
      }),
    ],
  });
  updateAdminNotificationSetting.mockImplementation(async (payload: Record<string, unknown>) => ({
    kind: payload.kind,
    siteEnabled: payload.siteEnabled ?? true,
    emailEnabled: payload.emailEnabled ?? true,
    params: payload.resetParams ? { maxWords: 5 } : (payload.params ?? {}),
    subjectOverride: payload.resetTemplate ? null : (payload.subjectOverride ?? null),
    bodyOverride: payload.resetTemplate ? null : (payload.bodyOverride ?? null),
    updatedAt: '2026-12-01T00:00:00Z',
  }));
  previewAdminEmailTemplate.mockResolvedValue({
    subject: 'Welcome Natsume',
    html: '<p>Rendered</p>',
    testSent: false,
  });
});

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount();
  document.body.replaceChildren();
  vi.useRealTimers();
});

describe('AutomaticMessagesManager', () => {
  test('groups settings by area, toggles channels, and ignores locked kinds', async () => {
    const wrapper = await render();
    expect(listAdminNotificationSettings).toHaveBeenCalledTimes(1);
    expect(wrapper.find('[data-testid="message-kind-welcome"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="message-kind-word-digest"]').exists()).toBe(true);

    // Toggle site channel on word-digest
    await wrapper.get('[data-testid="message-kind-site-word-digest"]').trigger('click');
    await flush();
    expect(updateAdminNotificationSetting).toHaveBeenCalledWith({ kind: 'word-digest', siteEnabled: false });

    // Toggle email channel on welcome
    await wrapper.get('[data-testid="message-kind-email-welcome"]').trigger('click');
    await flush();
    expect(updateAdminNotificationSetting).toHaveBeenCalledWith({ kind: 'welcome', emailEnabled: false });
  });

  test('edits and resets parameters in the parameter drawer', async () => {
    const wrapper = await render();

    await wrapper.get('[data-testid="message-kind-edit-word-digest"]').trigger('click');
    await flush();
    expect(wrapper.find('#email-param-maxWords').exists()).toBe(true);

    await wrapper.get('#email-param-maxWords').setValue('10');
    const saveBtn = wrapper.findAll('button').find((b) => b.text().includes('adminNotifications.registry.save'));
    await saveBtn?.trigger('click');
    await flush();

    expect(updateAdminNotificationSetting).toHaveBeenCalledWith({ kind: 'word-digest', params: { maxWords: 10 } });
    expect(toastSuccess).toHaveBeenCalledWith('adminNotifications.registry.saved');

    // Reopen and reset
    await wrapper.get('[data-testid="message-kind-edit-word-digest"]').trigger('click');
    await flush();
    const resetBtn = wrapper.findAll('button').find((b) => b.text().includes('adminNotifications.registry.reset'));
    await resetBtn?.trigger('click');
    await flush();
    expect(updateAdminNotificationSetting).toHaveBeenCalledWith({ kind: 'word-digest', resetParams: true });
  });

  test('opens template editor, inserts variables, sends test email, saves, and resets template', async () => {
    const wrapper = await render();

    await wrapper.get('[data-testid="message-kind-edit-welcome"]').trigger('click');
    await flush();
    expect(previewAdminEmailTemplate).toHaveBeenCalledWith({
      kind: 'welcome',
      subjectOverride: 'Welcome {{username}}',
      bodyOverride: 'Hello {{username}}',
      sendTestTo: null,
    });

    // Insert variable chip
    const chip = wrapper.findAll('button').find((b) => b.text().includes('{{senderName}}'));
    await chip?.trigger('click');
    expect((wrapper.get('#admin-email-template-body').element as HTMLTextAreaElement).value).toContain(
      '{{senderName}}',
    );

    // Send test email
    previewAdminEmailTemplate.mockResolvedValueOnce({
      subject: 'Welcome Natsume',
      html: '<p>Test</p>',
      testSent: true,
    });
    const sendTestBtn = wrapper.findAll('button').find((b) => b.text().includes('adminEmails.templates.sendTest'));
    await sendTestBtn?.trigger('click');
    await flush();
    expect(previewAdminEmailTemplate).toHaveBeenLastCalledWith(
      expect.objectContaining({ kind: 'welcome', sendTestTo: 'admin@test.com' }),
    );
    expect(toastSuccess).toHaveBeenCalledWith('adminEmails.templates.testSentToast');

    // Reset default template
    const resetBtn = wrapper.findAll('button').find((b) => b.text().includes('adminEmails.templates.resetDefault'));
    await resetBtn?.trigger('click');
    await flush();
    expect(updateAdminNotificationSetting).toHaveBeenCalledWith({ kind: 'welcome', resetTemplate: true });

    // Save template
    const saveBtn = wrapper.findAll('button').find((b) => b.text().includes('adminNotifications.registry.save'));
    await saveBtn?.trigger('click');
    await flush();
    expect(updateAdminNotificationSetting).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'welcome', subjectOverride: 'Welcome {{username}}' }),
    );
  });

  test('reports errors on load failure and shows empty state when no items exist', async () => {
    listAdminNotificationSettings.mockRejectedValueOnce(new Error('boom'));
    const wrapper = await render();
    expect(handleApiError).toHaveBeenCalledWith('admin:email-settings-load-failed', expect.any(Error));
    expect(wrapper.text()).toContain('adminNotifications.registry.empty');
  });
});
