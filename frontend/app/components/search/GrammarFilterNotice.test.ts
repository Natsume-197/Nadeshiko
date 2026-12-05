// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, test, vi } from 'vitest';
import { ref } from 'vue';
import type { SearchableGrammarPoint } from '~/utils/grammar';

vi.stubGlobal('useI18n', () => ({
  t: (key: string, params?: Record<string, unknown>) => (params ? `${key}:${JSON.stringify(params)}` : key),
  locale: ref('en'),
}));
vi.stubGlobal('useLocalePath', () => (path: string) => path);
const openLoginModal = vi.fn();
vi.stubGlobal('useLoginModal', () => ({ openLoginModal }));

import GrammarFilterNotice from './GrammarFilterNotice.vue';

const teIru: SearchableGrammarPoint = {
  slug: 'te-iru-progressive',
  searchSlug: 'te-iru',
  name: 'ている',
  pattern: '〜ている',
  meaning: 'be doing',
  level: 'N5',
  sentences: 10,
};

function render(slugs: string[], catalog = new Map<string, SearchableGrammarPoint>()) {
  return mount(GrammarFilterNotice, {
    props: { slugs, catalog },
    global: { stubs: { UiBaseIcon: true, NuxtLink: { props: ['to'], template: '<a :href="to"><slot /></a>' } } },
  });
}

describe('grammar filter notice', () => {
  test('is absent without grammar filters', () => {
    expect(render([]).find('[data-testid="grammar-filter-notice"]').exists()).toBe(false);
  });

  test('links a known point to its lesson, and shows an unknown one by its slug', () => {
    const wrapper = render(['te-iru', 'mystery'], new Map([['te-iru', teIru]]));

    const chips = wrapper.findAll('[data-testid="grammar-filter-notice-chip"]');
    expect(chips).toHaveLength(2);
    expect(chips[0]?.get('a').text()).toBe('〜ている');
    expect(chips[0]?.get('a').attributes('href')).toContain('/grammar/');
    expect(chips[1]?.find('a').exists()).toBe(false);
    expect(chips[1]?.text()).toContain('mystery');
  });

  test('removing a chip names the slug it removes', async () => {
    const wrapper = render(['te-iru'], new Map([['te-iru', teIru]]));

    const remove = wrapper.get('button');
    expect(remove.attributes('aria-label')).toBe('searchFilters.removeGrammar:{"pattern":"〜ている"}');
    await remove.trigger('click');

    expect(wrapper.emitted('remove')).toEqual([['te-iru', false]]);
  });
});

describe('ruled-out points', () => {
  test('are listed after the required ones, struck, and removed as ruled out', async () => {
    const wrapper = mount(GrammarFilterNotice, {
      props: { slugs: [], excluded: ['te-iru'], catalog: new Map([['te-iru', teIru]]) },
      global: { stubs: { UiBaseIcon: true, NuxtLink: { props: ['to'], template: '<a :href="to"><slot /></a>' } } },
    });

    const chip = wrapper.get('[data-testid="grammar-filter-notice-chip"]');
    expect(chip.attributes('data-excluded')).toBe('true');
    expect(chip.get('a').classes()).toContain('line-through');
    expect(chip.text()).toContain('searchFilters.excludedGrammar');

    await chip.get('button').trigger('click');
    expect(wrapper.emitted('remove')).toEqual([['te-iru', true]]);
  });
});

describe('what the search did with a combination', () => {
  const mountWith = (access: string | null) =>
    mount(GrammarFilterNotice, {
      props: { slugs: ['te-iru', 'kara'], catalog: new Map(), access: access as never },
      global: { stubs: { UiBaseIcon: true, NuxtLink: { props: ['to'], template: '<a :href="to"><slot /></a>' } } },
    });

  test('says nothing for a patron', () => {
    expect(mountWith('patron').find('[data-testid="grammar-filter-notice-access"]').exists()).toBe(false);
  });

  test('says when today’s free combination is in use', () => {
    expect(mountWith('trial').get('[data-testid="grammar-filter-notice-access"]').text()).toContain(
      'searchFilters.noticeTrial',
    );
  });

  test('says only the first point was applied, with the step that unlocks the rest', async () => {
    const signedOut = mountWith('limited-sign-in').get('[data-testid="grammar-filter-notice-access"]');
    expect(signedOut.text()).toContain('searchFilters.noticeLimitedSignIn');
    await signedOut.get('button').trigger('click');
    expect(openLoginModal).toHaveBeenCalledWith('grammar_combo');

    const spent = mountWith('limited-patreon').get('[data-testid="grammar-filter-notice-access"]');
    expect(spent.text()).toContain('searchFilters.noticeLimitedPatreon');
    expect(spent.find('button').exists()).toBe(false);
    expect(spent.get('a').attributes('href')).toBe('/support');
  });
});
