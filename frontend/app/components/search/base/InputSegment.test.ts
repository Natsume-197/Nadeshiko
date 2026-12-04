// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, test, expect, beforeEach, afterEach, vi } from 'vitest';
import { computed, nextTick, reactive, ref, shallowRef } from 'vue';
import type { SearchableGrammarPoint } from '~/utils/grammar';

const route = reactive({ path: '/search/word', params: { query: 'word' }, query: {} as Record<string, unknown> });
const push = vi.fn();
const navigateTo = vi.fn();
const narrow = vi.fn();
const forget = vi.fn();
const clear = vi.fn();
const loadGrammar = vi.fn();
const grammarPoints = ref<SearchableGrammarPoint[]>([
  {
    slug: 'te-mo-ii',
    searchSlug: 'te-mo-ii',
    name: 'てもいい',
    pattern: '〜てもいい',
    meaning: 'may, it is fine to',
    level: 'N5',
    sentences: 400,
  },
]);

vi.stubGlobal('useI18n', () => ({ t: (k: string) => k, locale: ref('en') }));
vi.stubGlobal('useRoute', () => route);
vi.stubGlobal('useRouter', () => ({
  push,
  replace: vi.fn(),
  resolve: (target: { path: string; query?: Record<string, unknown> }) => ({
    fullPath: `${target.path}${target.query ? `?${new URLSearchParams(target.query as Record<string, string>).toString()}` : ''}`,
  }),
  currentRoute: shallowRef(route),
}));
vi.stubGlobal('navigateTo', navigateTo);
vi.stubGlobal('useState', (_key: string, init: () => unknown) => ref(init()));
vi.stubGlobal('useLocalePath', () => (p: unknown) => (typeof p === 'string' ? p : JSON.stringify(p)));
const useEventListener = vi.fn();
vi.stubGlobal('useEventListener', useEventListener);
vi.stubGlobal('onClickOutside', vi.fn());
vi.stubGlobal('useDebounceFn', (fn: unknown) => fn);
vi.stubGlobal('navigateSearchSentence', vi.fn());
vi.stubGlobal('userStore', () => ({ isLoggedIn: true, preferences: {} }));
vi.stubGlobal('useSearchRecents', () => ({
  recents: ref([]),
  loading: ref(false),
  clearing: ref(false),
  isRecording: ref(false),
  load: vi.fn(),
  remember: vi.fn(),
  forget,
  clear,
  narrow,
}));
vi.stubGlobal('useSearchGrammarCatalog', () => ({
  points: grammarPoints,
  loaded: ref(true),
  loading: ref(false),
  failed: ref(false),
  bySlug: computed(() => new Map(grammarPoints.value.map((p) => [p.slug, p]))),
  load: loadGrammar,
}));

import { useEnterSubmit } from '~/composables/useEnterSubmit';
vi.stubGlobal('useEnterSubmit', useEnterSubmit);

import InputSegment from './InputSegment.vue';

const recent = (query: string) => ({ query, media: null });

const mounted: { unmount: () => void }[] = [];

function render(items: ReturnType<typeof recent>[] = []) {
  narrow.mockReturnValue(items);
  const wrapper = mount(InputSegment, {
    global: {
      mocks: { $t: (k: string) => k },
      stubs: {
        SearchCommandMenu: {
          props: ['mode', 'filterOptions', 'recents', 'showRecentsSection', 'grammarPoints', 'activeOptionId'],
          emits: ['select-filter', 'select-recent', 'toggle-grammar', 'exit-grammar'],
          template: `<div data-testid="command-menu" :data-mode="mode" :data-active-id="activeOptionId ?? ''">
            <ul data-testid="filters">
              <li v-for="f in filterOptions" :key="f.kind" :data-filter="f.kind" :data-enabled="f.enabled"
                :data-active="activeOptionId === 'search-filter-' + f.kind"
                @click="$emit('select-filter', f.kind)">{{ f.kind }}</li>
            </ul>
            <ul v-if="showRecentsSection && recents.length" data-testid="recents">
              <li v-for="(it, i) in recents" :key="i" :data-recent="i"
                :data-active="activeOptionId === 'search-recent-' + i"
                @click="$emit('select-recent', i)">{{ it.query }}</li>
            </ul>
            <ul v-if="mode === 'grammar'" data-testid="grammar-list">
              <li v-for="g in grammarPoints" :key="g.slug" :data-grammar="g.slug"
                @click="$emit('toggle-grammar', g)">{{ g.pattern }}</li>
            </ul>
          </div>`,
        },
        SearchModalBatch: true,
        UiBaseIcon: true,
        NuxtLink: { props: ['to'], template: '<a><slot /></a>' },
      },
    },
    attachTo: document.body,
  });
  mounted.push(wrapper);
  return wrapper;
}

const input = (w: ReturnType<typeof render>) => w.get('[data-testid="search-input"]');
const activeRow = (w: ReturnType<typeof render>) => input(w).attributes('aria-activedescendant') ?? null;
const rowsShown = (w: ReturnType<typeof render>) => w.findAll('[data-recent]').map((n) => n.text());

async function arrow(w: ReturnType<typeof render>, key: 'ArrowDown' | 'ArrowUp') {
  await input(w).trigger('keydown', { key });
}

beforeEach(() => {
  vi.clearAllMocks();
  route.path = '/search/word';
  route.params = { query: 'word' };
  route.query = {};
  narrow.mockReturnValue([]);
});

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount();
  document.body.replaceChildren();
});

describe('the box itself', () => {
  test('starts from the query in the URL', () => {
    expect((input(render()).element as HTMLInputElement).value).toBe('word');
  });

  test('follows the URL when the reader navigates', async () => {
    const wrapper = render();
    route.params = { query: 'other' };
    await nextTick();

    expect((input(wrapper).element as HTMLInputElement).value).toBe('other');
  });

  test('the clear button empties text and active chips', async () => {
    route.query = { match: 'contains', grammar: 'te-mo-ii' };
    const wrapper = render();

    await wrapper.get('[data-testid="search-clear"]').trigger('click');

    expect((input(wrapper).element as HTMLInputElement).value).toBe('');
    expect(wrapper.find('[data-testid="search-chip-contains"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="search-chip-grammar"]').exists()).toBe(false);
  });

  test('renders chips from URL and Backspace on empty input removes the last chip', async () => {
    route.params = { query: '' };
    route.query = { match: 'contains', grammar: 'te-mo-ii' };
    const wrapper = render();

    expect(wrapper.find('[data-testid="search-chip-contains"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="search-chip-grammar"]').text()).toContain('〜てもいい');

    await input(wrapper).trigger('keydown', { key: 'Backspace' });
    expect(wrapper.find('[data-testid="search-chip-grammar"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="search-chip-contains"]').exists()).toBe(true);
  });
});

describe('opening the contextual command menu', () => {
  test('focusing the box offers filters and recents', async () => {
    const wrapper = render([recent('猫'), recent('犬')]);

    await input(wrapper).trigger('focus');

    expect(wrapper.find('[data-testid="command-menu"]').exists()).toBe(true);
    expect(rowsShown(wrapper)).toEqual(['猫', '犬']);
  });

  test('opens filters even when history is empty', async () => {
    const wrapper = render([]);

    await input(wrapper).trigger('focus');

    expect(wrapper.find('[data-testid="command-menu"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="recents"]').exists()).toBe(false);
  });

  test('typing grammar:n5 switches to the grammar submenu and loads catalog', async () => {
    route.params = { query: '' };
    const wrapper = render([]);
    await input(wrapper).trigger('focus');
    await input(wrapper).setValue('grammar:n5');
    await nextTick();

    expect(wrapper.get('[data-testid="command-menu"]').attributes('data-mode')).toBe('grammar');
    expect(loadGrammar).toHaveBeenCalled();
    expect(wrapper.findAll('[data-grammar]').map((n) => n.attributes('data-grammar'))).toEqual(['te-mo-ii']);
  });

  describe('coming back to the tab', () => {
    const windowHandler = (name: 'focus' | 'blur') => {
      const calls = vi.mocked(useEventListener).mock.calls as unknown as [unknown, string, () => void][];
      const call = calls.find(([target, event]) => target === window && event === name);
      if (!call) throw new Error(`no window ${name} listener`);
      return call[2];
    };

    test('the browser handing focus back to the box does not open it', async () => {
      const wrapper = render([recent('猫')]);
      (input(wrapper).element as HTMLInputElement).focus();
      await new Promise((r) => setTimeout(r, 0));

      windowHandler('blur')();
      windowHandler('focus')();
      await input(wrapper).trigger('focus');

      expect(wrapper.find('[data-testid="command-menu"]').exists()).toBe(false);
    });

    test('a real focus afterwards still opens it', async () => {
      const wrapper = render([recent('猫')]);
      (input(wrapper).element as HTMLInputElement).focus();
      await new Promise((r) => setTimeout(r, 0));

      windowHandler('blur')();
      windowHandler('focus')();
      await new Promise((r) => setTimeout(r, 0));
      await input(wrapper).trigger('focus');

      expect(rowsShown(wrapper)).toEqual(['猫']);
    });
  });

  test('an arrow opens it too', async () => {
    const wrapper = render([recent('猫')]);

    await arrow(wrapper, 'ArrowDown');

    expect(wrapper.find('[data-testid="command-menu"]').exists()).toBe(true);
  });
});

describe('keyboard navigation across filters and recents', () => {
  async function open(items: ReturnType<typeof recent>[]) {
    const wrapper = render(items);
    await input(wrapper).trigger('focus');
    return wrapper;
  }

  test('nothing is preselected, so Enter submits what was typed', async () => {
    const wrapper = await open([recent('猫'), recent('犬')]);

    expect(activeRow(wrapper)).toBeNull();
  });

  test('down walks enabled filters then recents and returns to typing at the end', async () => {
    const wrapper = await open([recent('猫')]);

    await arrow(wrapper, 'ArrowDown');
    expect(activeRow(wrapper)).toBe('search-filter-exact');
    await arrow(wrapper, 'ArrowDown');
    expect(activeRow(wrapper)).toBe('search-filter-contains');
    await arrow(wrapper, 'ArrowDown');
    expect(activeRow(wrapper)).toBe('search-filter-exclude');
    await arrow(wrapper, 'ArrowDown');
    expect(activeRow(wrapper)).toBe('search-filter-grammar');
    await arrow(wrapper, 'ArrowDown');
    expect(activeRow(wrapper)).toBe('search-recent-0');
    await arrow(wrapper, 'ArrowDown');
    expect(activeRow(wrapper)).toBeNull();
  });

  test('up from typing lands on the last row', async () => {
    const wrapper = await open([recent('猫'), recent('犬')]);

    await arrow(wrapper, 'ArrowUp');

    expect(activeRow(wrapper)).toBe('search-recent-1');
  });

  test('typing clears the highlight', async () => {
    const wrapper = await open([recent('猫'), recent('犬')]);
    await arrow(wrapper, 'ArrowDown');
    expect(activeRow(wrapper)).toBeTruthy();

    await input(wrapper).setValue('ね');
    await nextTick();

    expect(activeRow(wrapper)).toBeNull();
  });

  test('Escape shuts the menu', async () => {
    const wrapper = await open([recent('猫')]);

    await input(wrapper).trigger('keydown', { key: 'Escape' });

    expect(wrapper.find('[data-testid="command-menu"]').exists()).toBe(false);
  });

  test('Tab shuts it too', async () => {
    const wrapper = await open([recent('猫')]);

    await input(wrapper).trigger('keydown', { key: 'Tab' });

    expect(wrapper.find('[data-testid="command-menu"]').exists()).toBe(false);
  });

  test('a key the IME is still holding is not navigation', async () => {
    const wrapper = await open([recent('猫'), recent('犬')]);

    await input(wrapper).trigger('keydown', { key: 'ArrowDown', keyCode: 229 });

    expect(activeRow(wrapper)).toBeNull();
  });
});
