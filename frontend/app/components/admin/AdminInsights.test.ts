// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, test, expect, beforeEach, afterEach, vi } from 'vitest';
import { nextTick } from 'vue';

const handleApiError = vi.fn();
vi.mock('~/utils/apiError', () => ({ handleApiError: (...a: unknown[]) => handleApiError(...a) }));

const sdk = {
  getAdminApiUsage: vi.fn(),
  getAdminDictionaries: vi.fn(),
  listAdminAuditLog: vi.fn(),
};
vi.stubGlobal('useNadeshikoSdk', () => sdk);
vi.stubGlobal('useI18n', () => ({
  t: (key: string, params?: Record<string, unknown>) => (params ? `${key}(${JSON.stringify(params)})` : key),
}));
vi.stubGlobal('useFormat', () => ({
  formatNumber: (n: number) => String(n),
  formatDate: (d: unknown) => String(d),
  formatRelativeTime: (d: unknown) => String(d),
}));
vi.stubGlobal('useLocalePath', () => (to: unknown) => to);

import ApiUsageManager from './ApiUsageManager.vue';
import AuditLogManager from './AuditLogManager.vue';
import DictionariesManager from './DictionariesManager.vue';
import { auditActionKey, auditSummary } from './auditFormat';
import { formatBytes } from '~/utils/formatBytes';

const mounted: { unmount: () => void }[] = [];

async function flush() {
  for (let i = 0; i < 6; i++) await nextTick();
}

async function render(component: Parameters<typeof mount>[0]) {
  const wrapper = mount(component, {
    global: {
      stubs: {
        UiBaseIcon: true,
        NuxtLink: { props: ['to'], template: '<a :data-to="JSON.stringify(to)"><slot /></a>' },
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
});

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount();
  document.body.replaceChildren();
});

describe('ApiUsageManager', () => {
  beforeEach(() => {
    sdk.getAdminApiUsage.mockResolvedValue({
      period: 202612,
      periods: [202612, 202611],
      totalRequests: 9500,
      total: 2,
      items: [
        {
          userId: 7,
          name: 'kobo',
          email: 'k@x.test',
          role: 'USER',
          requestCount: 9000,
          monthlyQuotaLimit: 10000,
          quotaSource: 'tier',
          quotaOverride: null,
        },
        {
          userId: 8,
          name: 'light',
          email: 'l@x.test',
          role: 'USER',
          requestCount: 500,
          monthlyQuotaLimit: 20000,
          quotaSource: 'override',
          quotaOverride: 20000,
        },
      ],
    });
  });

  test('shows the period, totals and each account share of its limit, linking to the account', async () => {
    const wrapper = await render(ApiUsageManager);
    expect(sdk.getAdminApiUsage).toHaveBeenCalledWith({ limit: 25, offset: 0 });
    expect(wrapper.get('[data-testid="usage-total-requests"]').text()).toBe('9500');
    const percents = wrapper.findAll('[data-testid="usage-percent"]').map((p) => p.text());
    expect(percents).toEqual(['90%', '3%']);
    const links = wrapper.findAll('[data-to]').map((l) => JSON.parse(l.attributes('data-to') ?? '{}'));
    expect(links).toContainEqual({ path: '/admin/users', query: { user: 7 } });
  });

  test('switching the period refetches from the first page', async () => {
    const wrapper = await render(ApiUsageManager);
    await wrapper.get('[data-testid="usage-period"]').setValue('202611');
    await flush();
    expect(sdk.getAdminApiUsage).toHaveBeenLastCalledWith({ limit: 25, offset: 0, period: 202611 });
  });
});

describe('DictionariesManager', () => {
  test('shows storage, problems and top accounts, and flags the feature being off', async () => {
    sdk.getAdminDictionaries.mockResolvedValue({
      enabled: false,
      artifacts: { ready: 4, processing: 1, failed: 1, zipBytes: 50 * 1024 ** 2, indexedBytes: 3 * 1024 ** 3 },
      links: 9,
      accounts: 3,
      pendingUploads: 0,
      problems: [
        {
          id: 1,
          title: 'Broken',
          revision: 'r1',
          status: 'failed',
          errorMessage: 'bad zip',
          zipBytes: 1024,
          createdAt: '2026-12-01',
          importStartedAt: null,
          accounts: [{ userId: 3, email: 'a@x.test' }],
        },
      ],
      topAccounts: [{ userId: 3, name: 'a', email: 'a@x.test', dictionaries: 2, indexedBytes: 1024 ** 3 }],
    });
    const wrapper = await render(DictionariesManager);
    expect(wrapper.find('[data-testid="dict-disabled"]').exists()).toBe(true);
    expect(wrapper.get('[data-testid="dict-failed"]').text()).toBe('1');
    expect(wrapper.get('[data-testid="dict-indexed"]').text()).toBe('3.0 GB');
    expect(wrapper.get('[data-testid="dict-problems"]').text()).toContain('bad zip');
    expect(wrapper.findAll('[data-testid="dict-top-row"]')).toHaveLength(1);
  });
});

describe('AuditLogManager', () => {
  test('lists entries and filters by action group', async () => {
    sdk.listAdminAuditLog.mockResolvedValue({
      items: [
        {
          id: 1,
          action: 'user.quota',
          actorId: 1,
          actorName: 'kevin',
          targetUserId: 5,
          targetLabel: 't@x.test',
          details: { before: { limit: 10000 }, after: { limit: 20000 } },
          createdAt: '2026-12-01',
        },
      ],
      total: 1,
    });
    const wrapper = await render(AuditLogManager);
    expect(wrapper.get('[data-testid="audit-summary"]').text()).toBe('10000 → 20000');

    await wrapper.get('[data-testid="audit-action"]').setValue('user.');
    await flush();
    expect(sdk.listAdminAuditLog).toHaveBeenLastCalledWith({ limit: 25, offset: 0, action: 'user.' });
  });
});

describe('auditFormat', () => {
  const t = (key: string) => key;
  const entry = (action: string, details: Record<string, unknown>) =>
    ({ id: 1, action, details, createdAt: '' }) as never;

  test('summarizes each action', () => {
    expect(auditActionKey('user.sessions_revoked')).toBe('adminAudit.actions.user_sessions_revoked');
    expect(auditSummary(entry('user.role', { from: 'USER', to: 'MOD' }), t, String)).toBe(
      'accountSettings.dashboard.roles.USER → accountSettings.dashboard.roles.MOD',
    );
    expect(auditSummary(entry('user.ban', { reason: 'spam', expiresInSeconds: 7 * 86_400 }), t, String)).toBe(
      'adminUsers.banDays.7 · spam',
    );
    expect(auditSummary(entry('user.ban', { reason: null, expiresInSeconds: null }), t, String)).toBe(
      'adminUsers.banDays.0',
    );
    expect(auditSummary(entry('feedback.handled', { feedbackId: 12 }), t, String)).toBe('#12');
    expect(auditSummary(entry('user.deleted', {}), t, String)).toBe('');
  });

  test('formats bytes', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(1536)).toBe('2 KB');
    expect(formatBytes(5 * 1024 ** 2)).toBe('5.0 MB');
    expect(formatBytes(5 * 1024 ** 2, 'en')).toBe('5 MB');
    expect(formatBytes(1.4 * 1024 ** 3, 'es')).toBe('1,4 GB');
  });
});
