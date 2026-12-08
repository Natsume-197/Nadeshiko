// @vitest-environment happy-dom
import { mount, flushPromises } from '@vue/test-utils';
import { describe, test, expect, beforeEach, vi } from 'vitest';
import { ref } from 'vue';

const loadOverview = vi.fn();
const setComprehensionFilter = vi.fn();
const openLoginModal = vi.fn();
const isLoggedIn = ref(true);

const overview = ref<any>(null);
const isEnabled = ref(true);
const level = ref<0 | 1 | 2 | 3 | null>(null);
const classCounts = ref<{ 0: number; 1: number; 2: number; 3: number } | null>(null);
const paywallPrompt = ref<{ reason: 'upgrade'; level?: number } | null>(null);

vi.mock('~/composables/useVocabulary', () => ({
  useVocabulary: () => ({
    overview,
    isEnabled,
    level,
    classCounts,
    paywallPrompt,
    setComprehensionFilter,
    loadOverview,
  }),
}));

vi.stubGlobal('userStore', () => ({
  get isLoggedIn() {
    return isLoggedIn.value;
  },
}));
vi.stubGlobal('useLoginModal', () => ({ openLoginModal }));
vi.stubGlobal('useI18n', () => ({ t: (k: string) => k }));
vi.stubGlobal('useFormat', () => ({ formatNumber: (n: number) => String(n) }));
vi.stubGlobal('useLocalePath', () => (p: string) => p);
vi.stubGlobal('usePostHog', () => ({ capture: vi.fn() }));

import ComprehensionFilterMenu from './ComprehensionFilterMenu.vue';

function mountMenu() {
  return mount(ComprehensionFilterMenu, {
    global: {
      stubs: {
        UiBaseIcon: true,
        NuxtLink: { props: ['to'], template: '<a :href="to"><slot /></a>' },
      },
    },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  isLoggedIn.value = true;
  isEnabled.value = true;
  level.value = null;
  classCounts.value = { 0: 12, 1: 45, 2: 1200, 3: 5 };
  paywallPrompt.value = null;
  overview.value = {
    enabled: true,
    counts: { known: 500, learning: 10, ignored: 0 },
    access: { unlimited: true },
  };
});

describe('ComprehensionFilterMenu', () => {
  test('renders Off and i+0..i+3 with formatted counts and selects a level when unlocked', async () => {
    const wrapper = mountMenu();
    await flushPromises();

    expect(loadOverview).toHaveBeenCalledTimes(1);
    expect(wrapper.text()).toContain('i+0');
    expect(wrapper.text()).toContain('1k+');

    const buttons = wrapper.findAll('button');
    // buttons: [Off, i+0, i+1, i+2, i+3]
    await buttons[2]!.trigger('click');
    expect(setComprehensionFilter).toHaveBeenCalledWith(1, 'exact');
    expect(wrapper.emitted('selected')).toHaveLength(1);

    await buttons[0]!.trigger('click');
    expect(setComprehensionFilter).toHaveBeenCalledWith(null, 'exact');
  });

  test.each(['Seed', 'Flower', 'Nadeshiko', 'an admin'])(
    'selects i+0 through i+3 when the server unlocks the filter for %s',
    async () => {
      overview.value = { ...overview.value, access: { unlimited: true } };
      const wrapper = mountMenu();
      await flushPromises();

      const buttons = wrapper.findAll('button');
      for (const level of [0, 1, 2, 3] as const) {
        await buttons[level + 1]!.trigger('click');
        expect(setComprehensionFilter).toHaveBeenLastCalledWith(level, 'exact');
      }
      expect(wrapper.find('[data-testid="smart-search-paywall"]').exists()).toBe(false);
      expect(wrapper.find('[data-testid="smart-search-free-remaining"]').exists()).toBe(false);
    },
  );

  test('shows how many free i+N searches remain and still runs the filter', async () => {
    overview.value.access.unlimited = false;
    overview.value.quota = { used: 6, remaining: 4, limit: 10, resetAtUtc: '2026-12-09T00:00:00.000Z' };

    const wrapper = mountMenu();
    await flushPromises();

    expect(wrapper.get('[data-testid="smart-search-free-remaining"]').text()).toContain(
      'comprehensionFilter.freeRemaining',
    );
    const buttons = wrapper.findAll('button');
    await buttons[2]!.trigger('click');
    expect(setComprehensionFilter).toHaveBeenCalledWith(1, 'exact');
    expect(wrapper.find('[data-testid="smart-search-paywall"]').exists()).toBe(false);
  });

  test.each(['a free account', 'a declined membership', 'an expired membership'])(
    'keeps the Patreon paywall for %s once the free samples are used up',
    async () => {
      overview.value = {
        ...overview.value,
        access: { unlimited: false },
        quota: { used: 10, remaining: 0, limit: 10, resetAtUtc: '2026-12-09T00:00:00.000Z' },
      };
      const wrapper = mountMenu();
      await flushPromises();

      await wrapper.findAll('button')[2]!.trigger('click');
      expect(setComprehensionFilter).not.toHaveBeenCalled();
      expect(paywallPrompt.value).toEqual({ reason: 'upgrade', level: 1 });
      await flushPromises();

      const paywall = wrapper.get('[data-testid="smart-search-paywall"]');
      expect(paywall.text()).toContain('comprehensionFilter.paywall.unlockSeed');
      expect(paywall.text()).not.toContain('vocabulary.startTrial');
      expect(paywall.get('a').attributes('href')).toBe('/supporters');
    },
  );

  test('asks a signed-out reader to sign in instead of showing the paywall', async () => {
    isLoggedIn.value = false;
    isEnabled.value = false;
    overview.value = null;

    const wrapper = mountMenu();
    await flushPromises();

    expect(wrapper.get('[data-testid="smart-search-sign-in"]').text()).toContain('comprehensionFilter.signIn');
    const buttons = wrapper.findAll('button');
    await buttons[2]!.trigger('click');
    expect(openLoginModal).toHaveBeenCalledWith('smart_search');
    expect(setComprehensionFilter).not.toHaveBeenCalled();
    expect(wrapper.find('[data-testid="smart-search-paywall"]').exists()).toBe(false);
  });

  test('clears filter when continuing regular search from paywall', async () => {
    overview.value.access.unlimited = false;
    paywallPrompt.value = { reason: 'upgrade', level: 2 };

    const wrapper = mountMenu();
    await flushPromises();

    const paywall = wrapper.get('[data-testid="smart-search-paywall"]');
    const continueBtn = paywall.findAll('button').at(-1)!;
    await continueBtn.trigger('click');

    expect(paywallPrompt.value).toBeNull();
    expect(setComprehensionFilter).toHaveBeenCalledWith(null);
  });
});
