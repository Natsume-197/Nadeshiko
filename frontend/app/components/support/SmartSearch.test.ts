// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, test, vi } from 'vitest';
import { ref } from 'vue';

vi.stubGlobal('useI18n', () => ({
  t: (k: string, p?: Record<string, unknown>) => (p ? `${k}(${JSON.stringify(p)})` : k),
  locale: ref('en'),
}));
const capture = vi.fn();
vi.stubGlobal('usePostHog', () => ({ capture }));
vi.stubGlobal('useMotionPreference', () => ({ prefersReducedMotion: () => true }));

import SmartSearch from './SmartSearch.vue';

function mountSection() {
  return mount(SmartSearch, {
    global: {
      stubs: {
        'i18n-t': { props: ['keypath'], template: '<h2>{{ keypath }}<slot name="accent" /></h2>' },
      },
    },
  });
}

type Wrapper = ReturnType<typeof mountSection>;
const rows = (wrapper: Wrapper) => wrapper.findAll('[data-testid="support-smart-search-sentence"]');
const marks = (row: ReturnType<typeof rows>[number]) => row.findAll('.demo-new').map((el) => el.text());

describe('SupportSmartSearch', () => {
  test('rests on the finished search for 勇気, with no price and no button out', async () => {
    const wrapper = mountSection();
    await flushPromises();

    expect(wrapper.text()).toContain('support.smartSearch.body');
    expect(wrapper.get('[data-testid="support-smart-search-query"]').text()).toBe('勇気');
    expect(wrapper.find('a').exists()).toBe(false);
    expect(wrapper.html()).not.toMatch(/\$\d|seed|smartSearch\.free/i);
    expect(capture).toHaveBeenCalledWith('smart_search_paywall_shown', { source: 'supporters' });
  });

  test('the filter has the real counts and no i+0, since a word you look up is one you do not know', async () => {
    const wrapper = mountSection();
    await flushPromises();

    const counts = wrapper.findAll('[data-testid="support-smart-search-count"]').map((el) => Number(el.text()));
    expect(counts).toEqual([13, 4, 7, 2]);
    expect(wrapper.find('[data-testid="support-smart-search-level-0"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="support-smart-search-level-all"]').attributes('aria-pressed')).toBe('true');
    expect(wrapper.find('[data-testid="support-smart-search-caption"]').exists()).toBe(false);
    expect(rows(wrapper)).toHaveLength(3);
  });

  test('on i+1 the word looked up is the only new word in each sentence', async () => {
    const wrapper = mountSection();
    await flushPromises();

    await wrapper.get('[data-testid="support-smart-search-level-1"]').trigger('click');
    expect(wrapper.get('[data-testid="support-smart-search-level-1"]').attributes('aria-pressed')).toBe('true');
    expect(wrapper.get('[data-testid="support-smart-search-caption"]').text()).toBe(
      'support.smartSearch.except.l1({"word":"勇気"})',
    );
    expect(wrapper.text()).toContain('support.smartSearch.sentences({"count":4})');
    expect(rows(wrapper)).toHaveLength(3);
    for (const row of rows(wrapper)) expect(marks(row)).toEqual(['勇気']);
  });

  test('every level lists framed sentences with exactly that many new words, the word among them', async () => {
    const wrapper = mountSection();
    await flushPromises();

    for (const lvl of [1, 2, 3]) {
      await wrapper.get(`[data-testid="support-smart-search-level-${lvl}"]`).trigger('click');
      expect(rows(wrapper).length).toBeGreaterThan(0);
      for (const row of rows(wrapper)) {
        expect(marks(row)).toHaveLength(lvl);
        expect(marks(row).some((mark) => mark.includes('勇気'))).toBe(true);
        expect(row.text()).toContain(`i+${lvl}`);
        expect(row.get('[data-testid="support-smart-search-frame"]').attributes('src')).toMatch(
          /^\/assets\/supporters\/smart\/\w+\.webp$/,
        );
      }
    }
  });
});
