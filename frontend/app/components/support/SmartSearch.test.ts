// @vitest-environment happy-dom
import { mount, flushPromises } from '@vue/test-utils';
import { describe, expect, test, vi } from 'vitest';
import { ref } from 'vue';
import { FREE_DAILY_SMART_SEARCH_LIMIT } from '@brigadasos/nadeshiko-shared/smartSearchAccess';
import { SUPPORT_TIERS, tierCheckoutUrl } from '~/utils/supportTiers';

vi.stubGlobal('useI18n', () => ({
  t: (k: string, p?: Record<string, unknown>) => (p ? `${k}(${JSON.stringify(p)})` : k),
  locale: ref('en'),
}));
vi.stubGlobal('useFormat', () => ({ formatUsdWhole: (n: number) => `$${n}` }));
const capture = vi.fn();
vi.stubGlobal('usePostHog', () => ({ capture }));
vi.stubGlobal('onMounted', (fn: () => void) => fn());

import SmartSearch from './SmartSearch.vue';

describe('SupportSmartSearch', () => {
  test('sells i+N from the Seed price, with the daily free sample count and a Patreon checkout', async () => {
    const seed = SUPPORT_TIERS.find((tier) => tier.key === 'seed');
    expect(seed).toBeDefined();

    const wrapper = mount(SmartSearch, {
      global: {
        stubs: {
          UiBaseIcon: true,
          'i18n-t': { props: ['keypath'], template: '<h2>{{ keypath }}<slot name="accent" /></h2>' },
        },
      },
    });
    await flushPromises();

    const html = wrapper.html();
    expect(html).toContain('support.smartSearch.headline');
    expect(html).toContain('support.smartSearch.headlineAccent');
    expect(html).toContain(`support.smartSearch.included({"price":"$${seed?.priceUsd}"})`);
    expect(html).toContain(`support.smartSearch.samples({"count":${FREE_DAILY_SMART_SEARCH_LIMIT}})`);
    expect(html).toContain('support.smartSearch.stepImport');
    expect(html).toContain('support.smartSearch.stepPick');
    expect(wrapper.get('[data-testid="support-smart-search-cta"]').attributes('href')).toBe(
      seed ? tierCheckoutUrl(seed) : '',
    );
    expect(capture).toHaveBeenCalledWith('smart_search_paywall_shown', { source: 'supporters' });

    await wrapper.get('[data-testid="support-smart-search-cta"]').trigger('click');
    expect(capture).toHaveBeenCalledWith('smart_search_paywall_cta_clicked', { source: 'supporters' });
  });
});
