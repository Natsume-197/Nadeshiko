// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, test, expect, beforeEach, afterEach, vi } from 'vitest';
import { nextTick } from 'vue';

const handleApiError = vi.fn();
vi.mock('~/utils/apiError', () => ({ handleApiError: (...a: unknown[]) => handleApiError(...a) }));

const listAdminFeedback = vi.fn();
const updateAdminFeedback = vi.fn();
const refreshOverview = vi.fn();

vi.stubGlobal('useNadeshikoSdk', () => ({ listAdminFeedback, updateAdminFeedback }));
vi.stubGlobal('useAdminOverview', () => ({ refresh: refreshOverview }));
vi.stubGlobal('useI18n', () => ({ t: (key: string) => key }));
vi.stubGlobal('useFormat', () => ({
  formatNumber: (n: number) => String(n),
  formatDate: (d: unknown) => String(d),
  formatRelativeTime: (d: unknown) => String(d),
}));
vi.stubGlobal('useLocalePath', () => (to: unknown) => to);

import FeedbackManager from './FeedbackManager.vue';

const mounted: { unmount: () => void }[] = [];

function item(id: number, overrides: Record<string, unknown> = {}) {
  return {
    id,
    body: `message ${id}`,
    email: 'reader@x.test',
    userId: null,
    username: null,
    pagePath: '/en/search/猫',
    locale: 'en',
    country: 'CO',
    userAgent: null,
    appVersion: '3.0.0',
    replayUrl: null,
    createdAt: '2026-12-01T00:00:00Z',
    handledAt: null,
    ...overrides,
  };
}

async function flush() {
  for (let i = 0; i < 6; i++) await nextTick();
}

async function render() {
  const wrapper = mount(FeedbackManager, {
    global: {
      stubs: { UiBaseIcon: true, NuxtLink: { props: ['to'], template: '<a data-testid="user-link"><slot /></a>' } },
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
  listAdminFeedback.mockResolvedValue({ items: [item(1), item(2)], total: 2, openCount: 2 });
  updateAdminFeedback.mockResolvedValue({});
});

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount();
  document.body.replaceChildren();
  vi.useRealTimers();
});

describe('FeedbackManager', () => {
  test('loads open feedback first and shows each message', async () => {
    const wrapper = await render();
    expect(listAdminFeedback).toHaveBeenCalledWith({ status: 'open', limit: 25, offset: 0 });
    const bodies = wrapper.findAll('[data-testid="feedback-body"]').map((b) => b.text());
    expect(bodies).toEqual(['message 1', 'message 2']);
  });

  test('links the replay and the reply address only when there is one', async () => {
    listAdminFeedback.mockResolvedValue({
      items: [item(1, { replayUrl: 'https://us.posthog.com/replay/s1' }), item(2, { email: null })],
      total: 2,
      openCount: 2,
    });
    const wrapper = await render();
    const [first, second] = wrapper.findAll('[data-testid="feedback-item"]');
    expect(first?.get('[data-testid="feedback-replay"]').attributes('href')).toBe('https://us.posthog.com/replay/s1');
    expect(first?.get('[data-testid="feedback-reply"]').attributes('href')).toMatch(/^mailto:reader@x\.test\?subject=/);
    expect(second?.find('[data-testid="feedback-replay"]').exists()).toBe(false);
    expect(second?.find('[data-testid="feedback-reply"]').exists()).toBe(false);
    expect(second?.text()).toContain('adminFeedback.anonymous');
  });

  test('marking handled updates it, refetches and refreshes the badges', async () => {
    const wrapper = await render();
    listAdminFeedback.mockClear();

    await wrapper.findAll('[data-testid="feedback-toggle"]')[0]?.trigger('click');
    await flush();

    expect(updateAdminFeedback).toHaveBeenCalledWith({ feedbackId: 1, handled: true });
    expect(listAdminFeedback).toHaveBeenCalledTimes(1);
    expect(refreshOverview).toHaveBeenCalled();
  });

  test('a handled item can be reopened', async () => {
    listAdminFeedback.mockResolvedValue({ items: [item(5, { handledAt: '2026-12-01' })], total: 1, openCount: 0 });
    const wrapper = await render();
    await wrapper.get('[data-testid="feedback-toggle"]').trigger('click');
    await flush();
    expect(updateAdminFeedback).toHaveBeenCalledWith({ feedbackId: 5, handled: false });
  });

  test('status and search reach the API from the first page', async () => {
    const wrapper = await render();
    listAdminFeedback.mockClear();

    await wrapper.get('[data-testid="feedback-status-handled"]').trigger('click');
    await flush();
    expect(listAdminFeedback).toHaveBeenLastCalledWith({ status: 'handled', limit: 25, offset: 0 });

    await wrapper.get('[data-testid="feedback-search"]').setValue('player');
    vi.advanceTimersByTime(300);
    await flush();
    expect(listAdminFeedback).toHaveBeenLastCalledWith({ status: 'handled', limit: 25, offset: 0, search: 'player' });
  });

  test('a failed load reports the error', async () => {
    listAdminFeedback.mockRejectedValue(new Error('nope'));
    await render();
    expect(handleApiError).toHaveBeenCalledWith('admin:feedback-fetch-failed', expect.any(Error), {
      toastKey: 'adminFeedback.loadError',
    });
  });
});
