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
const capture = vi.fn();
vi.stubGlobal('useLoginModal', () => ({ openLoginModal }));
vi.stubGlobal('usePostHog', () => ({ capture }));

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
  test('is absent without an access notice', () => {
    expect(render([]).find('[data-testid="grammar-filter-notice"]').exists()).toBe(false);
    expect(
      render(['te-iru'], new Map([['te-iru', teIru]]))
        .find('[data-testid="grammar-filter-notice"]')
        .exists(),
    ).toBe(false);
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
    capture.mockClear();
    expect(mountWith('trial').get('[data-testid="grammar-filter-notice-access"]').text()).toContain(
      'searchFilters.noticeTrial',
    );
    expect(capture).toHaveBeenCalledWith('grammar_filter_notice_shown', { access: 'trial', grammar_count: 2 });
  });

  test('says only the first point was applied, with the step that unlocks the rest', async () => {
    capture.mockClear();
    const signedOut = mountWith('limited-sign-in').get('[data-testid="grammar-filter-notice-access"]');
    expect(signedOut.text()).toContain('searchFilters.noticeLimitedSignIn');
    await signedOut.get('button').trigger('click');
    expect(openLoginModal).toHaveBeenCalledWith('grammar_combo');

    const spent = mountWith('limited-patreon').get('[data-testid="grammar-filter-notice-access"]');
    expect(spent.text()).toContain('searchFilters.noticeLimitedPatreon');
    expect(spent.find('button').exists()).toBe(false);
    expect(spent.get('a').attributes('href')).toBe('/plus');
    await spent.get('a').trigger('click');
    expect(capture).toHaveBeenCalledWith('grammar_filter_cta_clicked', { access: 'limited-patreon' });
  });
});
