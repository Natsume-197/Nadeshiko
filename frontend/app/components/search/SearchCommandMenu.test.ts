// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, test, vi } from 'vitest';
import { nextTick, ref } from 'vue';
import type { SearchableGrammarPoint } from '~/utils/grammar';
import { buildFilterOptions } from '~/utils/searchPopover';

vi.stubGlobal('useI18n', () => ({
  t: (key: string, params?: Record<string, unknown>) => (params ? `${key}:${JSON.stringify(params)}` : key),
  locale: ref('en'),
}));
vi.stubGlobal('useLocalePath', () => (path: string) => path);

import SearchCommandMenu from './SearchCommandMenu.vue';

const point = (slug: string, overrides: Partial<SearchableGrammarPoint> = {}): SearchableGrammarPoint => ({
  slug,
  searchSlug: slug,
  name: slug,
  pattern: `〜${slug}`,
  meaning: `${slug} meaning`,
  level: 'N5',
  sentences: 10,
  ...overrides,
});

type Props = InstanceType<typeof SearchCommandMenu>['$props'];

function render(overrides: Partial<Props> = {}, attached = false) {
  return mount(SearchCommandMenu, {
    ...(attached ? { attachTo: document.body } : {}),
    props: {
      mode: 'main',
      filterOptions: buildFilterOptions({ query: '食べる', matchMode: null, grammarSlugs: [] }),
      recents: [],
      showRecentsSection: true,
      grammarPoints: [],
      selectedGrammarSlugs: [],
      grammarFilter: '',
      activeOptionId: null,
      ...overrides,
    } as Props,
    global: {
      stubs: { UiBaseIcon: true, NuxtLink: { props: ['to'], template: '<a :href="to"><slot /></a>' } },
    },
  });
}

describe('main view', () => {
  test('lists the four filters with a preview of what each would do to the typed word', () => {
    const wrapper = render();

    const exact = wrapper.get('[data-testid="search-filter-option-exact"]');
    expect(exact.text()).toContain('searchFilters.exactTitle');
    expect(exact.text()).toContain('searchFilters.previewAction:{"preview":"\\"食べる\\""}');
    expect(wrapper.get('[data-testid="search-filter-option-contains"]').text()).toContain(
      'searchFilters.containsPreview',
    );
    expect(wrapper.get('[data-testid="search-filter-option-exclude"]').text()).toContain('食べる -…');
    expect(wrapper.get('[data-testid="search-filter-option-grammar"]').text()).toContain('searchFilters.grammarHint');
  });

  test('a disabled filter says why and ignores clicks', async () => {
    const wrapper = render({
      filterOptions: buildFilterOptions({ query: '', matchMode: 'CONTAINS', grammarSlugs: [] }),
    });

    const exact = wrapper.get('[data-testid="search-filter-option-exact"]');
    expect(exact.attributes('aria-disabled')).toBe('true');
    expect(exact.text()).toContain('searchFilters.exactDisabledWithContains');
    expect(wrapper.get('[data-testid="search-filter-option-exclude"]').text()).toContain(
      'searchFilters.excludeDisabledHint',
    );
    expect(wrapper.get('[data-testid="search-filter-option-contains"]').text()).toContain(
      'searchFilters.containsActiveTitle',
    );

    await exact.trigger('click');
    await exact.trigger('mouseenter');
    expect(wrapper.emitted('select-filter')).toBeUndefined();
    expect(wrapper.emitted('activate')).toBeUndefined();
  });

  test('picking a filter, hovering and leaving it report back to the box', async () => {
    const wrapper = render();
    const grammar = wrapper.get('[data-testid="search-filter-option-grammar"]');

    await grammar.trigger('mouseenter');
    await grammar.trigger('click');
    await grammar.trigger('mouseleave');

    expect(wrapper.emitted('activate')).toEqual([['search-filter-grammar']]);
    expect(wrapper.emitted('select-filter')).toEqual([['grammar']]);
    expect(wrapper.emitted('deactivate')).toHaveLength(1);
  });

  test('the grammar row counts what is already chosen', () => {
    const wrapper = render({
      filterOptions: buildFilterOptions({ query: '', matchMode: null, grammarSlugs: ['te-iru'] }),
      selectedGrammarSlugs: ['te-iru'],
    });

    expect(wrapper.get('[data-testid="search-filter-option-grammar"]').text()).toContain(
      'searchFilters.grammarSelectedCount:{"count":1,"max":5}',
    );
  });

  test('the highlighted row is the one the box announces', () => {
    const wrapper = render({ activeOptionId: 'search-filter-contains' });

    expect(wrapper.get('[data-testid="search-filter-option-contains"]').attributes('aria-selected')).toBe('true');
    expect(wrapper.get('[data-testid="search-filter-option-exact"]').attributes('aria-selected')).toBe('false');
  });
});

describe('recent searches', () => {
  const recents = [{ query: '猫' }, { query: '犬', media: { publicId: 'm1', name: 'Show' } }];

  test('sit in their own list under the filters, with a title-scoped one labelled', () => {
    const wrapper = render({ recents, showSeeAll: true });

    const list = wrapper.get('[data-testid="search-recents"] [role="listbox"]');
    expect(list.attributes('id')).toBe('search-recents-listbox');
    expect(wrapper.findAll('[data-testid="search-recents-item"]').map((row) => row.text())).toEqual([
      expect.stringContaining('猫'),
      expect.stringContaining('犬'),
    ]);
    expect(wrapper.get('[data-testid="search-recents-media"]').text()).toBe('Show');
    expect(wrapper.find('a[href="/user/activity"]').exists()).toBe(true);
  });

  test('are hidden while an operator is being typed', () => {
    expect(render({ recents, showRecentsSection: false }).find('[data-testid="search-recents"]').exists()).toBe(false);
  });

  test('can be run, forgotten one at a time, or cleared', async () => {
    const wrapper = render({ recents });
    const [first, second] = wrapper.findAll('[data-testid="search-recents-item"]');

    await second?.trigger('mouseenter');
    await first?.trigger('click');
    await second?.get('[data-testid="search-recents-forget"]').trigger('click');
    await wrapper.get('[data-testid="search-recents-clear"]').trigger('click');

    expect(wrapper.emitted('activate')).toEqual([['search-recent-1']]);
    expect(wrapper.emitted('select-recent')).toEqual([[0]]);
    // Forgetting a row is not running it.
    expect(wrapper.emitted('forget-recent')).toEqual([[1]]);
    expect(wrapper.emitted('clear-recents')).toHaveLength(1);
  });

  test('say so while they load and while they are being cleared', () => {
    const wrapper = render({ recents, recentsLoading: true, recentsClearing: true });

    expect(wrapper.text()).toContain('searchRecents.loading');
    expect(wrapper.get('[data-testid="search-recents-clear"]').attributes('disabled')).toBeDefined();
    expect(wrapper.get('[data-testid="search-recents-clear"]').text()).toBe('searchRecents.clearing');
  });
});

describe('grammar submenu', () => {
  const points = [point('te-iru'), point('kara'), point('ba', { level: 'N4' })];

  test('lists the points with their level and marks the chosen ones', () => {
    const wrapper = render({ mode: 'grammar', grammarPoints: points, selectedGrammarSlugs: ['kara'] });

    const rows = wrapper.findAll('[data-testid="search-grammar-item"]');
    expect(rows.map((row) => row.attributes('data-slug'))).toEqual(['te-iru', 'kara', 'ba']);
    expect(rows.map((row) => row.attributes('aria-selected'))).toEqual(['false', 'true', 'false']);
    expect(rows[2]?.text()).toContain('N4');
    expect(wrapper.text()).toContain('1/5');
  });

  test('a point that searches as another shows as chosen when that one is', () => {
    const wrapper = render({
      mode: 'grammar',
      grammarPoints: [point('te-iru-progressive', { searchSlug: 'te-iru' })],
      selectedGrammarSlugs: ['te-iru'],
    });

    expect(wrapper.get('[data-testid="search-grammar-item"]').attributes('aria-selected')).toBe('true');
  });

  test('at the limit, only the chosen points can still be toggled', async () => {
    const chosen = ['a', 'b', 'c', 'd', 'kara'];
    const wrapper = render({ mode: 'grammar', grammarPoints: points, selectedGrammarSlugs: chosen });
    const [teIru, kara] = wrapper.findAll('[data-testid="search-grammar-item"]');

    expect(teIru?.attributes('aria-disabled')).toBe('true');
    await teIru?.trigger('click');
    await teIru?.trigger('mouseenter');
    await kara?.trigger('click');

    expect(wrapper.emitted('toggle-grammar')).toEqual([[points[1]]]);
    expect(wrapper.emitted('activate')).toBeUndefined();
  });

  test('its own filter box takes focus, reports what is typed, and Escape goes back', async () => {
    const wrapper = render({ mode: 'grammar', grammarPoints: points }, true);
    await nextTick();
    await nextTick();
    const box = wrapper.get('[data-testid="search-grammar-filter-input"]');

    expect(document.activeElement).toBe(box.element);
    await box.setValue('n4');
    await box.trigger('keydown', { key: 'Escape' });
    await wrapper.get('[data-testid="search-grammar-back"]').trigger('click');

    expect(wrapper.emitted('update:grammarFilter')).toEqual([['n4']]);
    expect(wrapper.emitted('exit-grammar')).toHaveLength(2);
    wrapper.unmount();
  });

  test('Escape the IME is still holding does not leave the submenu', async () => {
    const wrapper = render({ mode: 'grammar', grammarPoints: points });

    await wrapper
      .get('[data-testid="search-grammar-filter-input"]')
      .trigger('keydown', { key: 'Escape', keyCode: 229 });

    expect(wrapper.emitted('exit-grammar')).toBeUndefined();
  });

  test('typed in the main box as `grammar:`, it has no second filter box', () => {
    const wrapper = render({ mode: 'grammar', grammarPoints: points, grammarTypedInMain: true });

    expect(wrapper.find('[data-testid="search-grammar-filter-input"]').exists()).toBe(false);
  });

  test.each([
    ['loading', { grammarLoading: true }, 'search-grammar-loading'],
    ['failed', { grammarFailed: true }, 'search-grammar-error'],
    ['empty', { grammarPoints: [] }, 'search-grammar-empty'],
  ])('says so when the catalog is %s', (_label, state, testId) => {
    const wrapper = render({ mode: 'grammar', grammarPoints: points, ...state });

    expect(wrapper.find(`[data-testid="${testId}"]`).exists()).toBe(true);
    expect(wrapper.find('[data-testid="search-grammar-item"]').exists()).toBe(false);
  });
});
