// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, test, expect, beforeEach, afterEach, vi } from 'vitest';
import { nextTick, reactive } from 'vue';

const handleApiError = vi.fn();
vi.mock('~/utils/apiError', () => ({ handleApiError: (...a: unknown[]) => handleApiError(...a) }));

const toastSuccess = vi.fn();
const toastError = vi.fn();
vi.mock('~/utils/toast', () => ({
  useToastSuccess: (...a: unknown[]) => toastSuccess(...a),
  useToastError: (...a: unknown[]) => toastError(...a),
}));

const listAdminNotificationBroadcasts = vi.fn();
const sendAdminNotificationBroadcast = vi.fn();
const getAdminUsersWithProviders = vi.fn();
const route = reactive<{ query: Record<string, string | undefined> }>({ query: {} });

vi.stubGlobal('useNadeshikoSdk', () => ({
  listAdminNotificationBroadcasts,
  sendAdminNotificationBroadcast,
  getAdminUsersWithProviders,
}));
vi.stubGlobal('useRoute', () => route);
vi.stubGlobal('useI18n', () => ({ t: (key: string) => key }));
vi.stubGlobal('useFormat', () => ({
  formatNumber: (n: number) => String(n),
  formatDate: (d: unknown) => String(d),
}));

import NotificationSendPanel from './NotificationSendPanel.vue';

const mounted: { unmount: () => void }[] = [];

function broadcastRow(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    kind: 'site-announcement',
    audience: 'ALL',
    targetUserId: null,
    targetUsername: null,
    title: `Title ${id}`,
    message: `Body ${id}`,
    linkUrl: '/blog/update',
    linkLabel: 'Read',
    status: 'SENT',
    recipientCount: 100,
    sentCount: 100,
    error: null,
    sentAt: '2026-12-01T00:00:00Z',
    createdAt: '2026-12-01T00:00:00Z',
    ...overrides,
  };
}

async function flush() {
  for (let i = 0; i < 6; i++) await nextTick();
}

async function render() {
  const wrapper = mount(NotificationSendPanel, {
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
  route.query = {};
  listAdminNotificationBroadcasts.mockResolvedValue({
    items: [
      broadcastRow('b1', { audience: 'ALL', status: 'SENT' }),
      broadcastRow('b2', { audience: 'PATRONS', status: 'SENDING' }),
      broadcastRow('b3', {
        audience: 'USER',
        targetUserId: 7,
        targetUsername: 'natsume',
        kind: 'admin-message',
        status: 'FAILED',
        error: 'boom',
      }),
      broadcastRow('b4', { audience: 'USER', targetUserId: 8, targetUsername: null, status: 'QUEUED', linkUrl: null }),
    ],
  });
  sendAdminNotificationBroadcast.mockResolvedValue(broadcastRow('b-new'));
  getAdminUsersWithProviders.mockResolvedValue({
    users: [{ id: 15, name: 'Haru', email: 'haru@test.com' }],
  });
});

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount();
  document.body.replaceChildren();
  vi.useRealTimers();
});

describe('NotificationSendPanel', () => {
  test('loads history rows with audience and status badges and handles load failure', async () => {
    const wrapper = await render();
    expect(listAdminNotificationBroadcasts).toHaveBeenCalledWith({ limit: 25 });
    expect(wrapper.findAll('[data-testid="notifications-history-row"]')).toHaveLength(4);
    expect(wrapper.text()).toContain('natsume');

    listAdminNotificationBroadcasts.mockRejectedValueOnce(new Error('offline'));
    await (wrapper.vm as unknown as { refresh: () => Promise<void> }).refresh();
    expect(handleApiError).toHaveBeenCalledWith('admin:notifications-load-failed', expect.any(Error));
  });

  test('validates required fields and relative links before opening confirmation modal for bulk sends', async () => {
    const wrapper = await render();

    // Missing title/message
    await wrapper.get('[data-testid="notifications-composer"]').trigger('submit');
    expect(toastError).toHaveBeenCalledWith('adminNotifications.send.missingFields');

    await wrapper.get('#notif-title').setValue('Big Release');
    await wrapper.get('#notif-message').setValue('Check out the new release.');

    // Invalid link
    await wrapper.get('[data-testid="notifications-add-link"]').trigger('click');
    await wrapper.get('#notif-link-url').setValue('https://evil.com');
    await wrapper.get('[data-testid="notifications-composer"]').trigger('submit');
    expect(toastError).toHaveBeenCalledWith('adminNotifications.send.invalidLink');

    // Valid relative link opens confirmation modal
    await wrapper.get('#notif-link-url').setValue('/blog/v3');
    await wrapper.get('#notif-link-label').setValue('Read notes');
    await wrapper.get('[data-testid="notifications-composer"]').trigger('submit');
    await flush();
    expect(wrapper.find('[data-testid="modal"]').exists()).toBe(true);

    // Confirming dispatches and resets the form
    await wrapper.get('[data-testid="notifications-confirm-send"]').trigger('click');
    await flush();
    expect(sendAdminNotificationBroadcast).toHaveBeenCalledWith({
      kind: 'site-announcement',
      audience: 'ALL',
      targetUserId: null,
      title: 'Big Release',
      message: 'Check out the new release.',
      linkUrl: '/blog/v3',
      linkLabel: 'Read notes',
    });
    expect(toastSuccess).toHaveBeenCalledWith('adminNotifications.send.sentToast');
    expect((wrapper.get('#notif-title').element as HTMLInputElement).value).toBe('');
  });

  test('supports USER audience with user search, picking a recipient, and sending directly without modal', async () => {
    const wrapper = await render();

    await wrapper.get('[data-testid="notifications-audience-USER"]').trigger('click');
    await flush();

    await wrapper.get('#notif-title').setValue('Direct note');
    await wrapper.get('#notif-message').setValue('Hello Haru');

    // Missing recipient
    await wrapper.get('[data-testid="notifications-composer"]').trigger('submit');
    expect(toastError).toHaveBeenCalledWith('adminNotifications.send.missingUser');

    // Search users (short query ignored, >= 2 chars triggers SDK)
    await wrapper.get('[data-testid="notifications-user-search"]').setValue('h');
    vi.advanceTimersByTime(300);
    await flush();
    expect(getAdminUsersWithProviders).not.toHaveBeenCalled();

    await wrapper.get('[data-testid="notifications-user-search"]').setValue('ha');
    vi.advanceTimersByTime(300);
    await flush();
    expect(getAdminUsersWithProviders).toHaveBeenCalledWith({ search: 'ha', limit: 6, offset: 0 });

    // Pick recipient
    await wrapper.get('[data-testid="notifications-user-hits"] button').trigger('click');
    await flush();
    expect(wrapper.get('[data-testid="notifications-recipient"]').text()).toContain('Haru');

    // Submit sends immediately (no confirm modal)
    await wrapper.get('[data-testid="notifications-composer"]').trigger('submit');
    await flush();
    expect(sendAdminNotificationBroadcast).toHaveBeenCalledWith({
      kind: 'admin-message',
      audience: 'USER',
      targetUserId: 15,
      title: 'Direct note',
      message: 'Hello Haru',
      linkUrl: null,
      linkLabel: null,
    });
  });

  test('pre-populates USER recipient from route query and handles send errors', async () => {
    route.query = { userId: '22', username: 'akira' };
    sendAdminNotificationBroadcast.mockRejectedValueOnce(new Error('fail'));
    const wrapper = await render();

    expect(wrapper.get('[data-testid="notifications-recipient"]').text()).toContain('akira');
    await wrapper.get('#notif-title').setValue('Hi');
    await wrapper.get('#notif-message').setValue('Test');
    await wrapper.get('[data-testid="notifications-composer"]').trigger('submit');
    await flush();
    expect(handleApiError).toHaveBeenCalledWith('admin:notifications-send-failed', expect.any(Error));
  });
});
