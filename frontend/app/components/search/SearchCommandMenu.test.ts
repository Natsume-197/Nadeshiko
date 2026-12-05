// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, test, vi } from 'vitest';
import { ref } from 'vue';
import type { SearchableGrammarPoint } from '~/utils/grammar';
import { buildFilterOptions } from '~/utils/searchPopover';
import type { RecentSearch } from '~/utils/searchRecents';

vi.stubGlobal('useI18n', () => ({
  t: (key: string, params?: Record<string, unknown>) => (params ? `${key}:${JSON.stringify(params)}` : key),
  locale: ref('en'),
}));
vi.stubGlobal('useLocalePath', () => (path: string) => path);

import SearchCommandMenu from './SearchCommandMenu.vue';
import SearchOperatorPill from './SearchOperatorPill.vue';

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

function render(overrides: Partial<Props> = {}) {
  return mount(SearchCommandMenu, {
    props: {
      mode: 'main',
      filterOptions: buildFilterOptions({ query: '食べる', tokens: [] }),
      recents: [],
      showRecentsSection: true,
      grammarPoints: [],
      selectedGrammarSlugs: [],
      activeOptionId: null,
      ...overrides,
    } as Props,
    global: {
      components: { SearchOperatorPill },
      stubs: { UiBaseIcon: true, NuxtLink: { props: ['to'], template: '<a :href="to"><slot /></a>' } },
    },
  });
}

describe('main view', () => {
  test('lists each filter as the key to type, in its colour, with what it does', () => {
    const wrapper = render();

    const rows = wrapper.findAll('[data-testid^="search-filter-option-"]');
    expect(rows.map((row) => row.get('[data-operator]').text())).toEqual([
      'exact:',
      'contains:',
      'exclude:',
      'grammar:',
      'len:',
    ]);
    const exact = wrapper.get('[data-testid="search-filter-option-exact"]');
    expect(exact.text()).toContain('searchFilters.exactTitle');
    expect(exact.text()).toContain('searchFilters.exactHint');
    expect(exact.get('[data-operator]').attributes('style')).toContain('--op');
    expect(wrapper.get('[data-testid="search-filter-option-grammar"]').text()).toContain('searchFilters.grammarHint');
  });

  test('an applied filter is marked, and says how to undo it', () => {
    const wrapper = render({
      filterOptions: buildFilterOptions({ query: '', tokens: [{ kind: 'exact', value: '食べる' }] }),
    });

    const exact = wrapper.get('[data-testid="search-filter-option-exact"]');
    expect(exact.text()).toContain('searchFilters.activeBadge');
    expect(exact.text()).toContain('searchFilters.exactActiveHint');
  });

  test('a disabled filter says why and ignores clicks', async () => {
    const wrapper = render({
      filterOptions: buildFilterOptions({ query: '', tokens: [{ kind: 'contains', value: '' }] }),
    });

    const exact = wrapper.get('[data-testid="search-filter-option-exact"]');
    expect(exact.attributes('aria-disabled')).toBe('true');
    expect(exact.text()).toContain('searchFilters.exactDisabledWithContains');
    // Exclude is never off: with no word it reads as "every sentence except these".
    expect(wrapper.get('[data-testid="search-filter-option-exclude"]').attributes('aria-disabled')).toBeUndefined();
    expect(wrapper.get('[data-testid="search-filter-option-contains"]').text()).toContain(
      'searchFilters.containsActiveHint',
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
      filterOptions: buildFilterOptions({ query: '', tokens: [{ kind: 'grammar', value: 'te-iru' }] }),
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
  const recents: RecentSearch[] = [
    { query: '猫', searchedAt: '2026-12-04T00:00:00Z', ids: [1] },
    { query: '犬', searchedAt: '2026-12-04T00:00:00Z', ids: [2], media: { publicId: 'm1', name: 'Show' } },
  ];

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

  test('is filtered by typing in the search box itself, and its back button returns to the keys', async () => {
    const wrapper = render({ mode: 'grammar', grammarPoints: points });

    expect(wrapper.find('input').exists()).toBe(false);
    expect(wrapper.text()).toContain('searchFilters.grammarTypeHint');
    await wrapper.get('[data-testid="search-grammar-back"]').trigger('click');

    expect(wrapper.emitted('exit-grammar')).toHaveLength(1);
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

describe('typing a value', () => {
  test('asks for the value while the key stands alone', () => {
    const wrapper = render({ mode: 'value', valueHint: { kind: 'exact', value: '' } });

    const hint = wrapper.get('[data-testid="search-value-hint"]');
    expect(hint.get('[data-operator]').text()).toBe('exact:');
    expect(hint.text()).toContain('searchFilters.typeValueExact');
    expect(wrapper.find('[data-testid^="search-filter-option-"]').exists()).toBe(false);
  });

  test('shows the chip Enter will add once there is a value', () => {
    const wrapper = render({ mode: 'value', valueHint: { kind: 'exclude', value: '車' } });

    const hint = wrapper.get('[data-testid="search-value-hint"]');
    expect(hint.text()).toContain('searchFilters.applyHint');
    expect(hint.get('[data-testid="search-value-preview"]').text()).toBe('exclude:車');
    expect(hint.text()).toContain('Enter');
  });
});

describe('on a phone', () => {
  test('the chip-to-be is a button that adds it', async () => {
    const wrapper = render({ mode: 'value', valueHint: { kind: 'exact', value: '食べる' } });

    await wrapper.get('[data-testid="search-value-apply"]').trigger('click');

    expect(wrapper.emitted('apply-value')).toHaveLength(1);
  });
});

describe('recent rows', () => {
  test('show their filters as chips beside their words', () => {
    const wrapper = render({
      recents: [{ query: 'x', searchedAt: '2026-12-04T00:00:00Z', ids: [] }],
      recentRows: [
        {
          plain: '食べる',
          chips: [
            { kind: 'exact', negated: false, label: 'て いる' },
            { kind: 'grammar', negated: true, label: 'から' },
          ],
        },
      ],
    });

    const row = wrapper.get('[data-testid="search-recents-item"]');
    expect(row.text()).toContain('食べる');
    expect(row.findAll('[data-testid="search-recents-chip"]').map((chip) => chip.text().replace(/\s+/g, ''))).toEqual([
      'exact:ている',
      '-grammar:から',
    ]);
  });
});

describe('ruling grammar out', () => {
  test('the grammar list says it is picking points to rule out', () => {
    const wrapper = render({ mode: 'grammar', grammarPoints: [point('kara')], grammarNegated: true });

    expect(wrapper.get('[data-testid="search-grammar-back"] [data-operator]').text()).toBe('-grammar:');
    expect(wrapper.text()).toContain('searchFilters.grammarExcludeHint');
  });
});

describe('length submenu', () => {
  const options = [
    { value: '-14', custom: true },
    { value: '-10', label: 'searchFilters.lenVeryShort' },
    { value: '21-40', label: 'searchFilters.lenMedium' },
    { value: '41-', label: 'searchFilters.lenLong' },
  ];

  test('lists the lengths by name, each with its range in words, and marks the applied one', () => {
    const wrapper = render({ mode: 'length', lengthOptions: options, selectedLength: '21-40' });

    const rows = wrapper.findAll('[data-testid="search-length-item"]');
    expect(rows.map((row) => row.findAll('span').map((span) => span.text()))).toEqual([
      ['searchFilters.lenCustom', 'searchFilters.lenUpTo:{"n":14}'],
      ['searchFilters.lenVeryShort', 'searchFilters.lenUpTo:{"n":10}'],
      ['searchFilters.lenMedium', 'searchFilters.lenBetween:{"min":21,"max":40}'],
      ['searchFilters.lenLong', 'searchFilters.lenAtLeast:{"n":41}'],
    ]);
    expect(rows.map((row) => row.attributes('aria-selected'))).toEqual(['false', 'false', 'true', 'false']);
    expect(wrapper.text()).toContain('searchFilters.lenTypeHint');
  });

  test('picking a row, pointing at it and going back report to the box', async () => {
    const wrapper = render({ mode: 'length', lengthOptions: options });
    const row = wrapper.findAll('[data-testid="search-length-item"]')[2];

    await row?.trigger('mouseenter');
    await row?.trigger('click');
    await wrapper.get('[data-testid="search-length-back"]').trigger('click');

    expect(wrapper.emitted('activate')).toEqual([['search-len-21-40']]);
    expect(wrapper.emitted('pick-length')).toEqual([['21-40']]);
    expect(wrapper.emitted('exit-grammar')).toHaveLength(1);
  });
});

describe('the lock on combining grammar points', () => {
  const points = [point('te-iru'), point('kara'), point('node')];

  test('offers today’s free combination without locking anything', () => {
    const wrapper = render({ mode: 'grammar', grammarPoints: points, grammarComboGate: 'trial-available' });

    const gate = wrapper.get('[data-testid="search-grammar-combo-gate"]');
    expect(gate.text()).toContain('searchFilters.grammarComboTrial');
    expect(gate.find('[data-testid="search-grammar-combo-sign-in"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="search-grammar-combo-patreon"]').attributes('href')).toBe('/support');
    expect(wrapper.find('[data-testid="search-grammar-item-lock"]').exists()).toBe(false);
  });

  test('shows locked points with a lock, refuses their pick, and offers sign-in when that unlocks the try', async () => {
    const wrapper = render({
      mode: 'grammar',
      grammarPoints: points,
      selectedGrammarSlugs: ['te-iru'],
      grammarComboGate: 'locked-sign-in',
      lockedGrammarSlugs: ['kara', 'node'],
    });

    const rows = wrapper.findAll('[data-testid="search-grammar-item"]');
    expect(rows.map((row) => row.attributes('aria-disabled'))).toEqual([undefined, 'true', 'true']);
    expect(rows.map((row) => row.find('[data-testid="search-grammar-item-lock"]').exists())).toEqual([
      false,
      true,
      true,
    ]);
    await rows[1]?.trigger('click');
    await rows[0]?.trigger('click');
    // The chosen point can still be taken off; a locked one cannot be picked.
    expect(wrapper.emitted('toggle-grammar')).toEqual([[points[0]]]);

    await wrapper.get('[data-testid="search-grammar-combo-sign-in"]').trigger('click');
    expect(wrapper.emitted('sign-in')).toHaveLength(1);
  });

  test('says when today’s free combination is spent', () => {
    const wrapper = render({ mode: 'grammar', grammarPoints: points, grammarComboGate: 'locked-patreon' });

    expect(wrapper.get('[data-testid="search-grammar-combo-gate"]').text()).toContain(
      'searchFilters.grammarComboLockedPatreon',
    );
  });
});

describe('a word belonging to its grammar filter', () => {
  test('offers a separately labelled optional word and emits edits and Apply', async () => {
    const wrapper = render({
      mode: 'grammar',
      grammarPoints: [point('nagara')],
      selectedGrammarSlugs: ['nagara'],
      grammarWordTokens: [{ value: 'nagara' }],
      grammarWordSuggestion: '分かる',
    });
    const field = wrapper.get('[data-testid="search-grammar-word"]');
    expect(wrapper.text()).toContain('searchFilters.grammarWordOptional');
    await field.setValue('食べる');
    expect(wrapper.emitted('update-grammar-word')?.at(-1)).toEqual(['nagara', '食べる']);
    await wrapper.get('[data-testid="search-grammar-use-word"]').trigger('click');
    expect(wrapper.emitted('update-grammar-word')?.at(-1)).toEqual(['nagara', '分かる']);
    await wrapper.get('[data-testid="search-grammar-apply"]').trigger('click');
    expect(wrapper.emitted('apply-grammar')).toHaveLength(1);
  });
  test('does not offer bound words for excluded points, and rejects multi-word input', () => {
    const props = {
      mode: 'grammar' as const,
      grammarPoints: [point('nagara')],
      selectedGrammarSlugs: ['nagara'],
      grammarWordTokens: [{ value: 'nagara', word: '食べる 歩く' }],
    };
    expect(
      render({ ...props, grammarNegated: true })
        .find('[data-testid="search-grammar-word"]')
        .exists(),
    ).toBe(false);
    expect(render(props).get('[data-testid="search-grammar-apply"]').attributes('disabled')).toBeDefined();
  });
});

describe('Japanese IME in the optional grammar word', () => {
  const grammarProps = {
    mode: 'grammar' as const,
    grammarPoints: [point('nagara')],
    selectedGrammarSlugs: ['nagara'],
    grammarWordTokens: [{ value: 'nagara' }],
  };
  test('commits only the converted word, not intermediate hiragana', async () => {
    const wrapper = render(grammarProps);
    const field = wrapper.get<HTMLInputElement>('[data-testid="search-grammar-word"]');
    await field.trigger('compositionstart');
    for (const kana of ['た', 'たべ', 'たべる']) {
      field.element.value = kana;
      await field.trigger('input', { isComposing: true });
      expect(wrapper.emitted('update-grammar-word')).toBeUndefined();
      expect(field.element.value).toBe(kana);
    }
    field.element.value = '食べる';
    await field.trigger('compositionend');
    expect(wrapper.emitted('update-grammar-word')).toEqual([['nagara', '食べる']]);
    await wrapper.setProps({ grammarWordTokens: [{ value: 'nagara', word: '食べる' }] });
    expect(field.element.value).toBe('食べる');
  });
  test('does not cancel Enter or Escape while choosing an IME candidate', async () => {
    const wrapper = render(grammarProps);
    const field = wrapper.get('[data-testid="search-grammar-word"]');
    await field.trigger('compositionstart');
    for (const key of ['Enter', 'Escape']) {
      const event = new KeyboardEvent('keydown', { key, isComposing: true, cancelable: true, bubbles: true });
      field.element.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(false);
    }
    expect(wrapper.emitted('apply-grammar')).toBeUndefined();
    expect(wrapper.emitted('exit-grammar')).toBeUndefined();
    await field.trigger('compositionend');
    const legacy = new KeyboardEvent('keydown', { key: 'Enter', keyCode: 229, cancelable: true, bubbles: true });
    field.element.dispatchEvent(legacy);
    expect(legacy.defaultPrevented).toBe(false);
    expect(wrapper.emitted('apply-grammar')).toBeUndefined();
    await field.trigger('keydown', { key: 'Enter' });
    expect(wrapper.emitted('apply-grammar')).toHaveLength(1);
  });
});
