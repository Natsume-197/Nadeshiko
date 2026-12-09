// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, test, vi } from 'vitest';
import { ref } from 'vue';

vi.stubGlobal('useI18n', () => ({
  t: (k: string, p?: Record<string, unknown>) => (p ? `${k}(${JSON.stringify(p)})` : k),
  locale: ref('en'),
}));

vi.stubGlobal('useFormat', () => ({ formatUsdWhole: (n: number) => `$${n}` }));
vi.stubGlobal('usePostHog', () => ({ capture: vi.fn() }));

import SupportHero from './Hero.vue';

function render() {
  return mount(SupportHero, {
    global: {
      stubs: {
        UiBaseIcon: true,
        'i18n-t': { props: ['keypath'], template: '<span>{{ keypath }}<slot name="accent" /></span>' },
      },
    },
  });
}

describe('Supporters hero', () => {
  test('the main button names the lowest price and jumps to the tiers; a link leads down to i+N', () => {
    const wrapper = render();

    const price = wrapper.get('[data-testid="support-hero-price"]');
    expect(price.attributes('href')).toBe('#support');
    expect(price.text()).toBe('supporters.hero.from({"price":"$5"})');
    expect(wrapper.get('[data-testid="support-hero-more"]').attributes('href')).toBe('#smart-search');
  });

  test('the phone shows a real i+1 search, with no theme picker', () => {
    const wrapper = render();

    const shot = wrapper.get('[data-testid="support-hero-shot"]');
    expect(shot.attributes('src')).toBe('/assets/supporters/hero-smart.webp');
    expect(shot.attributes('alt')).toBe('support.smartSearch.heroAlt');
    expect(wrapper.findAll('img')).toHaveLength(1);
    expect(wrapper.find('button').exists()).toBe(false);
  });
});
