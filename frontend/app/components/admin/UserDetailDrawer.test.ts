// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, test, expect, beforeEach, afterEach, vi } from 'vitest';
import { nextTick } from 'vue';

const handleApiError = vi.fn();
vi.mock('~/utils/apiError', () => ({ handleApiError: (...a: unknown[]) => handleApiError(...a) }));

const sdk = {
  getAdminUser: vi.fn(),
  listTiers: vi.fn(),
  updateAdminUserRole: vi.fn(),
  updateAdminUserQuota: vi.fn(),
  banUser: vi.fn(),
  unbanUser: vi.fn(),
  revokeAdminUserSessions: vi.fn(),
  deleteAdminUser: vi.fn(),
  listAdminAuditLog: vi.fn(),
};
const store = { userId: '1' };

vi.stubGlobal('useNadeshikoSdk', () => sdk);
vi.stubGlobal('userStore', () => store);
vi.stubGlobal('useI18n', () => ({ t: (key: string) => key }));
vi.stubGlobal('useFormat', () => ({
  formatNumber: (n: number) => String(n),
  formatDate: (d: unknown) => String(d),
  formatRelativeTime: (d: unknown) => String(d),
}));
vi.stubGlobal('useToastSuccess', vi.fn());

import UserDetailDrawer from './UserDetailDrawer.vue';

const mounted: { unmount: () => void }[] = [];

function detail(overrides: Record<string, unknown> = {}) {
  return {
    user: {
      id: 42,
      name: 'tanaka',
      email: 'tanaka@x.test',
      role: 'USER',
      emailVerified: true,
      banned: false,
      banReason: null,
      banExpires: null,
      lastSeenAt: null,
      quotaOverride: null,
      isPatron: false,
      createdAt: '2026-01-01',
      updatedAt: '2026-01-01',
      providers: ['google'],
      ...overrides,
    },
    signupCountry: 'JP',
    lastSeenCountry: null,
    quota: {
      userId: 42,
      tierId: 'free',
      effectiveTierId: 'free',
      quotaOverride: null,
      monthlyQuotaLimit: 10000,
      quotaSource: 'tier',
      quotaUsed: 2500,
      periodYyyymm: 202612,
    },
    patreon: null,
    trackers: [],
    sessions: [
      {
        id: 's1',
        createdAt: '2026-11-30',
        updatedAt: '2026-12-01',
        expiresAt: '2027-01-01',
        userAgent: 'Mozilla/5.0 (Windows NT 10.0) Firefox/140.0',
        country: 'CO',
        impersonated: false,
      },
    ],
    counts: { reports: 1, requests: 2, feedback: 0, collections: 3, apiKeys: 1 },
  };
}

async function flush() {
  for (let i = 0; i < 6; i++) await nextTick();
}

async function render(userId: number | null = 42) {
  const wrapper = mount(UserDetailDrawer, {
    props: { userId },
    global: {
      stubs: {
        UiBaseIcon: true,
        CommonBaseModal: { props: ['open'], template: '<div v-if="open"><slot /></div>' },
        CommonConfirmModal: {
          props: ['visible'],
          template:
            '<div v-if="visible" data-testid="confirm-modal"><button data-testid="confirm-ok" @click="$emit(\'confirm\')" /></div>',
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
  store.userId = '1';
  sdk.getAdminUser.mockResolvedValue(detail());
  sdk.listAdminAuditLog.mockResolvedValue({
    items: [
      {
        id: 1,
        action: 'user.role',
        actorId: 1,
        actorName: 'kevin',
        targetUserId: 42,
        targetLabel: 'tanaka@x.test',
        details: { from: 'USER', to: 'MOD' },
        createdAt: '2026-12-01',
      },
    ],
    total: 1,
  });
  sdk.listTiers.mockResolvedValue({
    tiers: [
      { id: 'free', displayName: 'Free', monthlyQuotaLimit: 10000 },
      { id: 'plus', displayName: 'Plus', monthlyQuotaLimit: 30000 },
    ],
  });
  for (const fn of [
    sdk.updateAdminUserRole,
    sdk.updateAdminUserQuota,
    sdk.banUser,
    sdk.unbanUser,
    sdk.revokeAdminUserSessions,
    sdk.deleteAdminUser,
  ]) {
    fn.mockResolvedValue({});
  }
});

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount();
  document.body.replaceChildren();
});

describe('UserDetailDrawer', () => {
  test('loads the account and shows its sessions and counts', async () => {
    const wrapper = await render();
    expect(sdk.getAdminUser).toHaveBeenCalledWith(42);
    expect(wrapper.text()).toContain('tanaka@x.test');
    expect(wrapper.get('[data-testid="user-sessions"]').text()).toContain('Firefox · Windows');
    expect(wrapper.get('[data-testid="user-detail-counts"]').text()).toContain('adminUsers.counts.collections 3');
  });

  test("shows the account's admin history", async () => {
    const wrapper = await render();
    expect(sdk.listAdminAuditLog).toHaveBeenCalledWith({ targetUserId: 42, limit: 8 });
    expect(wrapper.get('[data-testid="user-history"]').text()).toContain('adminAudit.actions.user_role');
  });

  test('saves only the quota fields that changed, and clears an override with null', async () => {
    const wrapper = await render();
    expect(wrapper.get('[data-testid="user-quota-save"]').attributes('disabled')).toBeDefined();

    await wrapper.get('[data-testid="user-override"]').setValue('20000');
    await wrapper.get('[data-testid="user-quota-save"]').trigger('click');
    await flush();
    expect(sdk.updateAdminUserQuota).toHaveBeenCalledWith({ userId: 42, quotaOverride: 20000 });

    sdk.getAdminUser.mockResolvedValue(detail());
    sdk.updateAdminUserQuota.mockClear();
    const withOverride = detail();
    withOverride.quota.quotaOverride = 20000 as never;
    sdk.getAdminUser.mockResolvedValue(withOverride);
    const second = await render();
    await second.get('[data-testid="user-override"]').setValue('');
    await second.get('[data-testid="user-tier"]').setValue('plus');
    await second.get('[data-testid="user-quota-save"]').trigger('click');
    await flush();
    expect(sdk.updateAdminUserQuota).toHaveBeenCalledWith({ userId: 42, tierId: 'plus', quotaOverride: null });
  });

  test('changes the role, but not on the admin’s own account', async () => {
    const wrapper = await render();
    await wrapper.get('[data-testid="user-role"]').setValue('MOD');
    await wrapper.get('[data-testid="user-role-save"]').trigger('click');
    await flush();
    expect(sdk.updateAdminUserRole).toHaveBeenCalledWith({ userId: 42, role: 'MOD' });

    store.userId = '42';
    const self = await render();
    expect(self.get('[data-testid="user-role"]').attributes('disabled')).toBeDefined();
    expect(self.get('[data-testid="user-delete"]').attributes('disabled')).toBeDefined();
  });

  test('bans with a reason and a length in seconds', async () => {
    const wrapper = await render();
    await wrapper.get('[data-testid="user-ban-reason"]').setValue('  spam  ');
    await wrapper.get('[data-testid="user-ban-days"]').setValue('7');
    await wrapper.get('[data-testid="user-ban-submit"]').trigger('click');
    await flush();
    expect(sdk.banUser).toHaveBeenCalledWith({ userId: 42, banReason: 'spam', banExpiresIn: 7 * 86_400 });
  });

  test('a permanent ban sends no expiry, and an active ban offers unban', async () => {
    const wrapper = await render();
    await wrapper.get('[data-testid="user-ban-submit"]').trigger('click');
    await flush();
    expect(sdk.banUser).toHaveBeenCalledWith({ userId: 42, banReason: '' });

    sdk.getAdminUser.mockResolvedValue(detail({ banned: true, banReason: 'spam' }));
    const banned = await render();
    await banned.get('[data-testid="user-unban"]').trigger('click');
    await flush();
    expect(sdk.unbanUser).toHaveBeenCalledWith({ userId: 42 });
  });

  test('sign out everywhere and delete both ask first', async () => {
    const wrapper = await render();

    await wrapper.get('[data-testid="user-signout"]').trigger('click');
    expect(sdk.revokeAdminUserSessions).not.toHaveBeenCalled();
    await wrapper.get('[data-testid="confirm-ok"]').trigger('click');
    await flush();
    expect(sdk.revokeAdminUserSessions).toHaveBeenCalledWith(42);

    await wrapper.get('[data-testid="user-delete"]').trigger('click');
    expect(sdk.deleteAdminUser).not.toHaveBeenCalled();
    await wrapper.get('[data-testid="confirm-ok"]').trigger('click');
    await flush();
    expect(sdk.deleteAdminUser).toHaveBeenCalledWith(42);
    expect(wrapper.emitted('deleted')?.[0]).toEqual([42]);
  });

  test('admin accounts cannot be deleted from here', async () => {
    sdk.getAdminUser.mockResolvedValue(detail({ role: 'ADMIN' }));
    const wrapper = await render();
    expect(wrapper.get('[data-testid="user-delete"]').attributes('disabled')).toBeDefined();
  });
});
