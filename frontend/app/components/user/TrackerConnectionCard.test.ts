// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { nextTick, ref } from 'vue';

const startLink = vi.fn();
const trackerState = ref<Record<string, unknown> | null>(null);
const handleApiErrorMock = vi.fn();
const toastErrorMock = vi.fn();
const fetchMock = vi.fn();

vi.mock('~/utils/apiError', async (importOriginal) => {
  const actual = await importOriginal<typeof import('~/utils/apiError')>();
  return { ...actual, handleApiError: (...args: unknown[]) => handleApiErrorMock(...args) };
});

vi.mock('~/utils/toast', () => ({
  useToastError: (...args: unknown[]) => toastErrorMock(...args),
}));

vi.mock('~/composables/useTrackerSync', () => ({
  useTrackerSync: () => ({
    state: trackerState,
    loading: ref(false),
    working: ref(false),
    load: vi.fn(),
    startLink,
    syncNow: vi.fn(),
    updateSettings: vi.fn(),
    disconnect: vi.fn(),
  }),
}));

vi.stubGlobal('useI18n', () => ({ t: (key: string) => key, locale: ref('en') }));
vi.stubGlobal('useLocalePath', () => (path: string) => path);
vi.stubGlobal('$fetch', (...args: unknown[]) => fetchMock(...args));

import TrackerConnectionCard from './TrackerConnectionCard.vue';

const mounted: { unmount: () => void }[] = [];

async function render(configuredProviders: string[]) {
  trackerState.value = {
    configuredProviders,
    canUsePatronPerks: false,
    connection: null,
    coverage: null,
    customLists: [],
    customListCount: 0,
    entries: [],
    missingAnime: [],
  };
  const wrapper = mount(TrackerConnectionCard, { global: { stubs: { UiBaseIcon: true, NuxtLink: true } } });
  mounted.push(wrapper);
  await nextTick();
  return wrapper;
}

beforeEach(() => vi.clearAllMocks());
afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount();
});

describe('MyAnimeList connect row', () => {
  test('starts MAL OAuth when MAL is configured', async () => {
    const wrapper = await render(['ANILIST', 'MAL']);

    const button = wrapper.get('[data-testid="tracker-connect-mal"]');
    expect(button.text()).toBe('connections.tracker.connectMal');
    expect(wrapper.text()).not.toContain('connections.tracker.comingSoon');

    await button.trigger('click');
    expect(startLink).toHaveBeenCalledWith('MAL');
  });

  test('stays a coming-soon row without a button when MAL is not configured', async () => {
    const wrapper = await render(['ANILIST']);

    expect(wrapper.find('[data-testid="tracker-connect-mal"]').exists()).toBe(false);
    expect(wrapper.text()).toContain('connections.tracker.comingSoon');
  });
});

describe('before the tracker state arrives', () => {
  test('shows both connect buttons disabled, never Unavailable or Coming soon', async () => {
    trackerState.value = null;
    const wrapper = mount(TrackerConnectionCard, { global: { stubs: { UiBaseIcon: true, NuxtLink: true } } });
    mounted.push(wrapper);
    await nextTick();

    const anilist = wrapper.get('[data-testid="tracker-connect-anilist"]');
    expect(anilist.text()).toBe('connections.tracker.connect');
    expect(anilist.attributes('disabled')).toBeDefined();
    expect(wrapper.get('[data-testid="tracker-connect-mal"]').attributes('disabled')).toBeDefined();
    expect(wrapper.text()).not.toContain('connections.tracker.unavailable');
    expect(wrapper.text()).not.toContain('connections.tracker.comingSoon');
  });
});

describe('requesting a missing anime', () => {
  const connectedState = (missingAnime: Record<string, unknown>[]) => ({
    configuredProviders: ['ANILIST', 'MAL'],
    canUsePatronPerks: false,
    connection: {
      provider: 'ANILIST',
      externalUsername: 'reader',
      lastSyncedAt: '2026-12-06T00:00:00.000Z',
      nextManualSyncAt: null,
      settings: { autoSyncEnabled: false, spoilerGuardEnabled: false, hidePlanToWatch: false },
      effectiveSettings: { autoSyncEnabled: false, spoilerGuardEnabled: false, hidePlanToWatch: false },
    },
    coverage: { inCatalog: 10, total: 11, missing: 1 },
    customLists: [],
    customListCount: 0,
    entries: [],
    missingAnime,
  });

  test('shows server detail inline and in toast on 400 without reporting to PostHog', async () => {
    const detail = 'This title is already on Nadeshiko. Say what is missing.';
    fetchMock.mockRejectedValueOnce({ status: 400, data: { detail } });

    trackerState.value = connectedState([
      {
        externalSource: 'ANILIST',
        externalId: '154587',
        title: 'Frieren: Beyond Journey’s End',
        status: 'WATCHING',
        sourceUrl: 'https://anilist.co/anime/154587',
        request: null,
      },
    ]);
    const wrapper = mount(TrackerConnectionCard, { global: { stubs: { UiBaseIcon: true, NuxtLink: true } } });
    mounted.push(wrapper);
    await nextTick();

    await wrapper.get('[data-testid="tracker-toggle-missing"]').trigger('click');
    await wrapper.get('[data-testid="tracker-request-missing"]').trigger('click');
    await nextTick();
    await nextTick();

    expect(toastErrorMock).toHaveBeenCalledWith(detail);
    expect(handleApiErrorMock).not.toHaveBeenCalled();
    expect(wrapper.get('[data-testid="tracker-request-error"]').text()).toBe(detail);
    expect(wrapper.find('[data-testid="tracker-request-missing"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="tracker-request-open-requests"]').exists()).toBe(true);
  });

  test('truncates titles longer than 180 characters before posting', async () => {
    fetchMock.mockResolvedValueOnce({ outcome: 'created' });
    const longTitle = 'A'.repeat(220);

    trackerState.value = connectedState([
      {
        externalSource: 'MAL',
        externalId: '999',
        title: longTitle,
        status: 'PLANNING',
        sourceUrl: 'https://myanimelist.net/anime/999',
        request: null,
      },
    ]);
    const wrapper = mount(TrackerConnectionCard, { global: { stubs: { UiBaseIcon: true, NuxtLink: true } } });
    mounted.push(wrapper);
    await nextTick();

    await wrapper.get('[data-testid="tracker-toggle-missing"]').trigger('click');
    await wrapper.get('[data-testid="tracker-request-missing"]').trigger('click');
    await nextTick();

    expect(fetchMock).toHaveBeenCalledWith('/v1/requests', {
      method: 'POST',
      body: {
        sourceUrl: 'https://myanimelist.net/anime/999',
        title: 'A'.repeat(180),
      },
    });
  });
});
