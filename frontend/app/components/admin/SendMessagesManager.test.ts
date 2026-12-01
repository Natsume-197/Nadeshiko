// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, test, expect, beforeEach, afterEach, vi } from 'vitest';
import { nextTick, reactive } from 'vue';

const route = reactive<{ query: Record<string, string | undefined> }>({ query: {} });
const replace = vi.fn((arg: { query: Record<string, string | undefined> }) => {
  route.query = { ...arg.query };
});
const navigateTo = vi.fn();

vi.stubGlobal('useI18n', () => ({ t: (key: string) => key }));
vi.stubGlobal('useRoute', () => route);
vi.stubGlobal('useRouter', () => ({ replace }));
vi.stubGlobal('useLocalePath', () => (to: unknown) => to);
vi.stubGlobal('navigateTo', navigateTo);

import SendMessagesManager from './SendMessagesManager.vue';

const mounted: { unmount: () => void }[] = [];

async function flush() {
  for (let i = 0; i < 6; i++) await nextTick();
}

const refreshSpy = vi.fn();

async function render() {
  const wrapper = mount(SendMessagesManager, {
    global: {
      stubs: {
        UiBaseIcon: true,
        AdminAnnouncementEditor: { template: '<div data-testid="stub-banner" />' },
        AdminNotificationSendPanel: {
          template: '<div data-testid="stub-notification" />',
          setup(_, { expose }) {
            expose({ refresh: refreshSpy });
          },
        },
        AdminEmailBroadcastsTab: {
          template:
            '<div data-testid="stub-email"><button data-testid="emit-log" @click="$emit(\'open-campaign-log\', \'spring-2026\')">log</button></div>',
          emits: ['open-campaign-log'],
          setup(_, { expose }) {
            expose({ refresh: refreshSpy });
          },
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
  route.query = {};
});

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount();
  document.body.replaceChildren();
});

describe('SendMessagesManager', () => {
  test('defaults to banner tab and switches tabs while dropping userId/username query params', async () => {
    route.query = { tab: 'notification', userId: '12', username: 'natsume' };
    const wrapper = await render();

    expect(wrapper.find('[data-testid="stub-notification"]').exists()).toBe(true);

    // Reload button delegates to the active panel's exposed refresh()
    await wrapper.get('button.nd-btn').trigger('click');
    expect(refreshSpy).toHaveBeenCalledTimes(1);

    // Switching to email tab drops userId/username and updates query
    await wrapper.get('[data-testid="send-tab-email"]').trigger('click');
    await flush();
    expect(replace).toHaveBeenCalledWith({ query: { tab: 'email' } });
    expect(wrapper.find('[data-testid="stub-email"]').exists()).toBe(true);

    // Campaign log event navigates to /admin/emails?campaign=...
    await wrapper.get('[data-testid="emit-log"]').trigger('click');
    expect(navigateTo).toHaveBeenCalledWith({ path: '/admin/emails', query: { campaign: 'spring-2026' } });

    // Switching back to banner hides the reload button
    await wrapper.get('[data-testid="send-tab-banner"]').trigger('click');
    await flush();
    expect(wrapper.find('[data-testid="stub-banner"]').exists()).toBe(true);
    expect(wrapper.find('button.nd-btn').exists()).toBe(false);
  });

  test('reacts to external route query tab changes', async () => {
    const wrapper = await render();
    expect(wrapper.find('[data-testid="stub-banner"]').exists()).toBe(true);

    route.query = { tab: 'email' };
    await flush();
    expect(wrapper.find('[data-testid="stub-email"]').exists()).toBe(true);
  });
});
