// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import SearchCommandMenu from './SearchCommandMenu.vue';
import type { SearchableGrammarPoint } from '~/utils/grammar';
import { buildFilterOptions, filterOptionId, grammarOptionId, type SearchOperatorKind } from '~/utils/searchPopover';

enableAutoUnmount(afterEach);

const point: SearchableGrammarPoint = {
  slug: 'desu',
  searchSlug: 'da',
  name: 'です',
  pattern: 'です',
  meaning: 'to be',
  level: 'N5',
  sentences: 12,
};

function render(props: Partial<InstanceType<typeof SearchCommandMenu>['$props']> = {}) {
  return mount(SearchCommandMenu, {
    attachTo: document.body,
    props: {
      mode: 'main',
      filterOptions: buildFilterOptions({ query: '', matchMode: null, grammarSlugs: [] }),
      recents: [],
      showRecentsSection: true,
      grammarPoints: [],
      selectedGrammarSlugs: [],
      grammarFilter: '',
      activeOptionId: null,
      ...props,
    },
    global: { stubs: { UiBaseIcon: true, NuxtLink: { props: ['to'], template: '<a :href="to"><slot /></a>' } } },
  });
}

beforeEach(() => {
  vi.stubGlobal('useI18n', () => ({ t: (key: string) => key }));
  vi.stubGlobal('useLocalePath', () => (path: string) => `/en${path}`);
});

describe('contextual filters', () => {
  test('offers filters with previews and emits the chosen action and keyboard highlight', async () => {
    const wrapper = render({
      filterOptions: buildFilterOptions({ query: '猫', matchMode: null, grammarSlugs: [] }),
      activeOptionId: filterOptionId('exact'),
    });
    const exact = wrapper.get('[data-testid="search-filter-option-exact"]');
    expect(exact.attributes('aria-selected')).toBe('true');
    expect(exact.text()).toContain('searchFilters.previewAction');
    expect(wrapper.get('[data-testid="search-filter-option-contains"]').text()).toContain(
      'searchFilters.containsPreview',
    );
    for (const kind of ['exact', 'contains', 'exclude', 'grammar']) {
      const option = wrapper.get(`[data-testid="search-filter-option-${kind}"]`);
      await option.trigger('mouseenter');
      await option.trigger('click');
      await option.trigger('mouseleave');
    }
    expect(wrapper.emitted('select-filter')).toEqual([['exact'], ['contains'], ['exclude'], ['grammar']]);
    const kinds: SearchOperatorKind[] = ['exact', 'contains', 'exclude', 'grammar'];
    expect(wrapper.emitted('activate')).toEqual(kinds.map((kind) => [filterOptionId(kind)]));
    expect(wrapper.emitted('deactivate')).toHaveLength(4);
  });

  test('disables Exact while Contains is active and explains why', async () => {
    const wrapper = render({
      filterOptions: buildFilterOptions({ query: '猫', matchMode: 'CONTAINS', grammarSlugs: ['da'] }),
      selectedGrammarSlugs: ['da'],
    });
    const exact = wrapper.get('[data-testid="search-filter-option-exact"]');
    expect(exact.attributes('aria-disabled')).toBe('true');
    expect(exact.text()).toContain('searchFilters.exactDisabledWithContains');
    expect(wrapper.text()).toContain('searchFilters.containsActiveTitle');
    expect(wrapper.text()).toContain('searchFilters.containsActiveHint');
    expect(wrapper.text()).toContain('searchFilters.grammarSelectedCount');
    await exact.trigger('click');
    await exact.trigger('mouseenter');
    expect(wrapper.emitted('select-filter')).toBeUndefined();
    expect(wrapper.emitted('activate')).toBeUndefined();
  });

  test('explains empty-input actions and marks an already exact query active', () => {
    const empty = render();
    expect(empty.text()).toContain('searchFilters.exactHint');
    expect(empty.text()).toContain('searchFilters.containsHint');
    expect(empty.text()).toContain('searchFilters.excludeDisabledHint');
    expect(empty.text()).toContain('searchFilters.grammarHint');
    const exact = render({ filterOptions: buildFilterOptions({ query: '"猫"', matchMode: null, grammarSlugs: [] }) });
    expect(exact.text()).toContain('searchFilters.exactActiveTitle');
    expect(exact.text()).toContain('searchFilters.activeBadge');
  });
});

describe('recent searches', () => {
  const recent = {
    query: '猫',
    searchedAt: '2026-12-01T00:00:00Z',
    ids: [],
    media: { publicId: 'title', name: 'A title' },
  };

  test('selects, highlights and forgets a recent without also selecting it', async () => {
    const wrapper = render({ recents: [recent], showSeeAll: true, recentsLoading: true });
    expect(wrapper.get('a').attributes('href')).toBe('/en/user/activity');
    expect(wrapper.text()).toContain('A title');
    expect(wrapper.text()).toContain('searchRecents.loading');
    const row = wrapper.get('[data-testid="search-recents-item"]');
    await row.trigger('mouseenter');
    await row.trigger('mouseleave');
    await row.trigger('click');
    await wrapper.get('[data-testid="search-recents-forget"]').trigger('click');
    await wrapper.get('[data-testid="search-recents-clear"]').trigger('click');
    expect(wrapper.emitted('select-recent')).toEqual([[0]]);
    expect(wrapper.emitted('forget-recent')).toEqual([[0]]);
    expect(wrapper.emitted('clear-recents')).toEqual([[]]);
    expect(wrapper.emitted('activate')).toEqual([['search-recent-0']]);
    expect(wrapper.emitted('deactivate')).toEqual([[]]);
  });

  test('disables clearing while pending and hides history when its section is disabled', async () => {
    const wrapper = render({ recents: [{ ...recent, media: { publicId: 'title' } }], recentsClearing: true });
    expect(wrapper.text()).toContain('searchRecents.inOneTitle');
    const clear = wrapper.get('[data-testid="search-recents-clear"]');
    expect(clear.attributes()).toHaveProperty('disabled');
    await clear.trigger('click');
    expect(wrapper.emitted('clear-recents')).toBeUndefined();
    await wrapper.setProps({ showRecentsSection: false });
    expect(wrapper.find('[data-testid="search-recents"]').exists()).toBe(false);
  });
});

describe('grammar submenu', () => {
  test('focuses the filter, updates its text and exits only on non-composing Escape', async () => {
    const wrapper = render({ mode: 'grammar' });
    await flushPromises();
    const input = wrapper.get('input');
    expect(document.activeElement).toBe(input.element);
    await input.setValue('N5');
    expect(wrapper.emitted('update:grammarFilter')).toEqual([['N5']]);
    await input.trigger('keydown', { key: 'Escape', isComposing: true });
    await input.trigger('keydown', { key: 'Escape', keyCode: 229 });
    await input.trigger('keydown', { key: 'ArrowDown' });
    expect(wrapper.emitted('exit-grammar')).toBeUndefined();
    await input.trigger('keydown', { key: 'Escape' });
    await wrapper.get('[data-testid="search-grammar-back"]').trigger('click');
    expect(wrapper.emitted('exit-grammar')).toEqual([[], []]);
  });

  test.each([
    [{ grammarLoading: true }, 'search-grammar-loading'],
    [{ grammarFailed: true }, 'search-grammar-error'],
    [{}, 'search-grammar-empty'],
  ])('reports submenu state %s', (state, testId) => {
    const wrapper = render({ mode: 'grammar', grammarTypedInMain: true, ...state });
    expect(wrapper.find('input').exists()).toBe(false);
    expect(wrapper.find(`[data-testid="${testId}"]`).exists()).toBe(true);
  });

  test('allows deselecting an alias at the limit but prevents adding another point', async () => {
    const other = { ...point, slug: 'nai', searchSlug: 'nai', pattern: 'ない' };
    const wrapper = render({
      mode: 'grammar',
      grammarPoints: [point, other],
      selectedGrammarSlugs: ['da', 'a', 'b', 'c', 'd'],
      activeOptionId: grammarOptionId(point.slug),
    });
    const rows = wrapper.findAll('[role="option"]');
    expect(rows[0]?.attributes('aria-selected')).toBe('true');
    expect(rows[1]?.attributes('aria-disabled')).toBe('true');
    await rows[0]?.trigger('click');
    await rows[0]?.trigger('mouseenter');
    await rows[0]?.trigger('mouseleave');
    await rows[1]?.trigger('click');
    await rows[1]?.trigger('mouseenter');
    expect(wrapper.emitted('toggle-grammar')).toEqual([[point]]);
    expect(wrapper.emitted('activate')).toEqual([[grammarOptionId(point.slug)]]);
    expect(wrapper.emitted('deactivate')).toEqual([[]]);
  });
});
