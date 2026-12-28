// @vitest-environment happy-dom
import { mount, flushPromises } from '@vue/test-utils';
import { describe, test, expect, beforeEach, vi } from 'vitest';
import { ref } from 'vue';
import { SUPPORT_TIERS } from '~/utils/supportTiers';

const loadOverview = vi.fn();
const setComprehensionFilter = vi.fn();
const openLoginModal = vi.fn();
const capture = vi.fn();
const navigateTo = vi.fn();
vi.stubGlobal('navigateTo', navigateTo);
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
vi.stubGlobal('useI18n', () => ({
  t: (key: string, params?: Record<string, unknown>) =>
    params && Object.keys(params).length > 0 ? `${key} ${JSON.stringify(params)}` : key,
}));
vi.stubGlobal('useFormat', () => ({
  formatNumber: (n: number) => String(n),
  formatUsdWhole: (n: number) => `$${n}`,
}));
vi.stubGlobal('useLocalePath', () => (p: string) => p);
vi.stubGlobal('usePostHog', () => ({ capture }));

import ComprehensionFilterMenu from './ComprehensionFilterMenu.vue';

const seedPrice = SUPPORT_TIERS.find((tier) => tier.key === 'seed')?.priceUsd;

function mountMenu() {
  return mount(ComprehensionFilterMenu, {
    global: {
      stubs: {
        UiBaseIcon: true,
        NuxtLink: { props: ['to'], template: '<a :href="to"><slot /></a>' },
        CommonBaseModal: {
          props: ['open', 'labelledby'],
          template: '<div v-if="open" role="dialog" aria-modal="true" :aria-labelledby="labelledby"><slot /></div>',
        },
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
  test('offers setup to a reader with only new cards without changing the search', async () => {
    overview.value.counts = { known: 0, learning: 0, ignored: 0, new: 12 };
    const wrapper = mountMenu();
    await flushPromises();
    expect(wrapper.text()).not.toContain('Anki');
    expect(wrapper.find('[role="dialog"]').exists()).toBe(false);
    expect(navigateTo).not.toHaveBeenCalled();
    await wrapper.get('[data-testid="smart-search-setup"] button').trigger('click');
    expect(navigateTo).toHaveBeenCalledWith({
      path: '/tools/vocabulary',
      query: { from: 'smart_search', via: 'search' },
    });
    expect(setComprehensionFilter).not.toHaveBeenCalled();
    expect(wrapper.emitted('selected')).toHaveLength(1);
    overview.value.frequencyBootstrapRank = 800;
    await flushPromises();
    expect(wrapper.find('[data-testid="smart-search-setup"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="comprehension-level-1"]').attributes('title')).toBe('searchSetup.one');
  });

  test('does not flash setup during loading or take away an active filter', async () => {
    overview.value = null;
    const wrapper = mountMenu();
    await flushPromises();
    expect(wrapper.find('[data-testid="smart-search-setup"]').exists()).toBe(false);
    overview.value = { counts: { known: 0 }, access: { unlimited: true } };
    level.value = 1;
    await flushPromises();
    expect(wrapper.find('[data-testid="comprehension-level-all"]').exists()).toBe(true);
  });
  test('renders i+0..i+3 with formatted counts, selects a level and turns it off on a second press', async () => {
    const wrapper = mountMenu();
    await flushPromises();

    expect(loadOverview).toHaveBeenCalledTimes(1);
    expect(wrapper.text()).toContain('i+0');
    expect(wrapper.text()).toContain('1k+');
    expect(wrapper.get('[data-testid="comprehension-level-all"]').attributes('aria-pressed')).toBe('true');

    await wrapper.get('[data-testid="comprehension-level-1"]').trigger('click');
    expect(setComprehensionFilter).toHaveBeenCalledWith(1, 'exact');
    expect(wrapper.emitted('selected')).toHaveLength(1);

    level.value = 1;
    await flushPromises();
    expect(wrapper.get('[data-testid="comprehension-level-1"]').attributes('aria-pressed')).toBe('true');
    const selected = wrapper.get('[data-testid="comprehension-level-1"]');
    expect(selected.attributes('title')).toBe('searchSetup.one');
    expect(selected.attributes('aria-label')).toContain('searchSetup.one');
    expect(wrapper.text()).not.toContain('searchSetup.one');
    await wrapper.get('[data-testid="comprehension-level-1"]').trigger('click');
    expect(setComprehensionFilter).toHaveBeenLastCalledWith(null, 'exact');
  });

  test('disables a level with no sentences, but keeps it usable while selected', async () => {
    classCounts.value = { 0: 0, 1: 5, 2: 17, 3: 21 };
    const wrapper = mountMenu();
    await flushPromises();

    const empty = wrapper.get('[data-testid="comprehension-level-0"]');
    expect(empty.attributes('disabled')).toBeDefined();
    await empty.trigger('click');
    expect(setComprehensionFilter).not.toHaveBeenCalled();
    expect(wrapper.get('[data-testid="comprehension-level-1"]').attributes('disabled')).toBeUndefined();

    level.value = 0;
    await flushPromises();
    expect(wrapper.get('[data-testid="comprehension-level-0"]').attributes('disabled')).toBeUndefined();
  });

  test('"All" turns the filter off', async () => {
    const wrapper = mountMenu();
    await flushPromises();

    level.value = 2;
    await flushPromises();
    expect(wrapper.get('[data-testid="comprehension-level-all"]').attributes('aria-pressed')).toBe('false');
    await wrapper.get('[data-testid="comprehension-level-all"]').trigger('click');
    expect(setComprehensionFilter).toHaveBeenLastCalledWith(null, 'exact');
  });

  test.each(['Seed', 'Flower', 'Nadeshiko', 'an admin'])(
    'selects i+0 through i+3 when the server unlocks the filter for %s',
    async () => {
      overview.value = { ...overview.value, access: { unlimited: true } };
      const wrapper = mountMenu();
      await flushPromises();

      for (const level of [0, 1, 2, 3] as const) {
        await wrapper.get(`[data-testid="comprehension-level-${level}"]`).trigger('click');
        expect(setComprehensionFilter).toHaveBeenLastCalledWith(level, 'exact');
      }
      expect(wrapper.find('[data-testid="smart-search-paywall"]').exists()).toBe(false);
      expect(wrapper.find('[data-testid="smart-search-free-badge"]').exists()).toBe(false);
      expect(wrapper.find('[data-testid="smart-search-free-remaining"]').exists()).toBe(false);
    },
  );

  test.each([10, 7, 4])('keeps %i searches in settings only', async (remaining) => {
    overview.value.access.unlimited = false;
    overview.value.quota = { remaining, limit: 10 };
    const wrapper = mountMenu();
    await flushPromises();
    expect(wrapper.find('[data-testid="smart-search-free-remaining"]').exists()).toBe(false);
    expect(wrapper.get('a').attributes('title')).toContain('comprehensionFilter.dailyQuota');
  });

  test.each([3, 2, 1])('shows the final %i searches and still runs the filter', async (remaining) => {
    overview.value.access.unlimited = false;
    overview.value.quota = { used: 10 - remaining, remaining, limit: 10, resetAtUtc: '2026-12-09T00:00:00.000Z' };

    const wrapper = mountMenu();
    await flushPromises();

    const badge = wrapper.get('[data-testid="smart-search-free-remaining"]');
    const short = badge.get('[aria-hidden="true"]');
    expect(short.text()).toContain('comprehensionFilter.remainingShort');
    expect(short.attributes('title')).toContain('comprehensionFilter.freeRemaining');
    expect(badge.get('.sr-only').text()).toBe(short.attributes('title'));
    await wrapper.get('[data-testid="comprehension-level-1"]').trigger('click');
    expect(setComprehensionFilter).toHaveBeenCalledWith(1, 'exact');
    expect(wrapper.find('[data-testid="smart-search-paywall"]').exists()).toBe(false);
  });

  test.each(['a free account', 'a declined membership', 'an expired membership'])(
    'shows the upsell under the levels for %s once the free samples are used up',
    async () => {
      overview.value = {
        ...overview.value,
        access: { unlimited: false },
        quota: { used: 10, remaining: 0, limit: 10, resetAtUtc: '2026-12-09T00:00:00.000Z' },
      };
      const wrapper = mountMenu();
      await flushPromises();

      expect(wrapper.get('[data-testid="smart-search-free-remaining"]').text()).toContain(
        'comprehensionFilter.dailyLimit',
      );
      const levelButton = wrapper.get('[data-testid="comprehension-level-1"]');
      expect(levelButton.attributes('aria-label')).toContain('comprehensionFilter.locked');
      expect(levelButton.find('[data-testid="comprehension-level-lock"]').exists()).toBe(true);
      expect(wrapper.find('[data-testid="smart-search-upsell"]').exists()).toBe(false);

      await levelButton.trigger('click');
      expect(setComprehensionFilter).not.toHaveBeenCalled();
      expect(paywallPrompt.value).toBeNull();
      expect(wrapper.emitted('selected')).toBeUndefined();

      const upsell = wrapper.get('[data-testid="comprehension-filter"]').get('[data-testid="smart-search-upsell"]');
      expect(upsell.text()).toContain('comprehensionFilter.paywall.matches {"count":"45","n":1}');
      expect(upsell.text()).toContain(`$${seedPrice}`);
      expect(upsell.text()).toContain('comprehensionFilter.paywall.support');
      expect(upsell.text()).not.toMatch(/seed/i);
      expect(upsell.get('a').attributes('href')).toBe('/plus#support');
      expect(wrapper.find('[data-testid="smart-search-paywall"]').exists()).toBe(false);
      expect(capture).toHaveBeenCalledWith('smart_search_upgrade_clicked', { level: 1, source: 'search-chip' });
      expect(capture).toHaveBeenCalledWith('smart_search_paywall_shown', { source: 'search-chip', level: 1 });

      await upsell.get('a').trigger('click');
      expect(capture).toHaveBeenCalledWith('smart_search_paywall_cta_clicked', { source: 'search-chip' });

      await levelButton.trigger('click');
      expect(wrapper.find('[data-testid="smart-search-upsell"]').exists()).toBe(false);
    },
  );

  test('opens the compact dialog when the paywall is set from outside the card', async () => {
    overview.value.access.unlimited = false;
    const wrapper = mountMenu();
    await flushPromises();

    paywallPrompt.value = { reason: 'upgrade', level: 1 };
    await flushPromises();

    const paywall = wrapper.get('[data-testid="smart-search-paywall"]');
    expect(paywall.attributes('role')).toBe('dialog');
    expect(paywall.attributes('aria-modal')).toBe('true');
    expect(paywall.attributes('aria-labelledby')).toBe('smart-search-paywall-title');
    expect(paywall.get('#smart-search-paywall-title').text()).toContain('comprehensionFilter.paywall.title');
    expect(paywall.text()).toContain(`$${seedPrice}`);
    expect(paywall.text()).toContain('comprehensionFilter.paywall.supportOnPatreon');
    expect(paywall.get('a').attributes('href')).toBe('/plus#support');
    expect(paywall.get('[data-testid="smart-search-paywall-matches"]').text()).toBe(
      'comprehensionFilter.paywall.matches {"count":"45","n":1}',
    );
    expect(paywall.get('[data-testid="smart-search-paywall-dismiss"]').attributes('aria-label')).toBe('common.close');
    expect(capture).toHaveBeenCalledWith('smart_search_paywall_shown', { source: 'search-dialog', level: 1 });

    await paywall.get('a').trigger('click');
    expect(capture).toHaveBeenCalledWith('smart_search_paywall_cta_clicked', { source: 'search-dialog' });
  });

  test('asks a signed-out reader to sign in instead of showing the paywall', async () => {
    isLoggedIn.value = false;
    isEnabled.value = false;
    overview.value = null;

    const wrapper = mountMenu();
    await flushPromises();

    expect(wrapper.text()).toContain('searchSetup.description');
    expect(openLoginModal).not.toHaveBeenCalled();
    await wrapper.get('[data-testid="smart-search-setup"] button').trigger('click');
    expect(navigateTo).not.toHaveBeenCalled();
    expect(openLoginModal).toHaveBeenCalledWith('smart_search');
    expect(setComprehensionFilter).not.toHaveBeenCalled();
    expect(wrapper.find('[data-testid="smart-search-paywall"]').exists()).toBe(false);
  });

  test('dismiss closes the paywall and leaves the search filter untouched', async () => {
    overview.value.access.unlimited = false;
    paywallPrompt.value = { reason: 'upgrade', level: 2 };

    const wrapper = mountMenu();
    await flushPromises();

    const paywall = wrapper.get('[data-testid="smart-search-paywall"]');
    expect(
      wrapper.find('[data-testid="comprehension-filter"]').find('[data-testid="smart-search-paywall"]').exists(),
    ).toBe(false);
    await paywall.get('[data-testid="smart-search-paywall-dismiss"]').trigger('click');

    expect(paywallPrompt.value).toBeNull();
    expect(setComprehensionFilter).not.toHaveBeenCalled();
    expect(wrapper.find('[data-testid="smart-search-paywall"]').exists()).toBe(false);
  });
});
