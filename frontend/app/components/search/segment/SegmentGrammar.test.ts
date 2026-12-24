// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { ref, type Ref } from 'vue';
import type { SentenceGrammarPoint } from '~/utils/sentenceGrammar';

const { loadSentenceGrammar } = vi.hoisted(() => ({ loadSentenceGrammar: vi.fn() }));
vi.mock('~/utils/sentenceGrammar', async (importOriginal) => ({
  ...(await importOriginal<typeof import('~/utils/sentenceGrammar')>()),
  loadSentenceGrammar,
}));

const states = new Map<string, Ref<unknown>>();
const user = { isLoggedIn: true, userId: 'u1' as string | null, isAdmin: false };
const query = ref<Record<string, string>>({});
const capture = vi.fn();
const navigateTo = vi.fn();
const openLoginModal = vi.fn();
const usage = vi.fn();

vi.stubGlobal('useState', <T>(key: string, init: () => T) => {
  if (!states.has(key)) states.set(key, ref(init()));
  return states.get(key) as Ref<T>;
});
vi.stubGlobal('useI18n', () => ({
  t: (key: string, values?: object) => (values ? `${key} ${JSON.stringify(values)}` : key),
}));
vi.stubGlobal('useRoute', () => ({
  get query() {
    return query.value;
  },
}));
vi.stubGlobal('useLocalePath', () => (path: string) => `/es${path}`);
vi.stubGlobal('useLoginModal', () => ({ openLoginModal }));
vi.stubGlobal('userStore', () => user);
vi.stubGlobal('usePostHog', () => ({ capture }));
vi.stubGlobal('navigateTo', navigateTo);
vi.stubGlobal('$fetch', usage);
vi.stubGlobal('useMotionPreference', () => ({ scrollBehavior: () => 'auto' }));
const scrollIntoView = vi.fn();
HTMLElement.prototype.scrollIntoView = scrollIntoView;

import SegmentGrammar from './SegmentGrammar.vue';
import { useSearchFilterUsage } from '~/composables/useSearchFilterUsage';

const point = (slug: string, name: string, b: number, e: number, level = 'N5'): SentenceGrammarPoint => ({
  slug,
  name,
  pattern: `〜${name}`,
  meaning: `${slug} meaning`,
  level: level as SentenceGrammarPoint['level'],
  spans: [{ b, e }],
});
const WO = point('wo', 'を', 1, 2);
const SHIMAU = point('te-shimau', 'てしまう', 4, 8, 'N4');
const KKE = point('kke', 'っけ', 8, 10, 'NON_JLPT');

const today = () => new Date().toISOString().slice(0, 10);
const mounted: { unmount: () => void }[] = [];

async function open(points: SentenceGrammarPoint[] | Error) {
  if (points instanceof Error) loadSentenceGrammar.mockRejectedValueOnce(points);
  else loadSentenceGrammar.mockResolvedValue(points);
  const wrapper = mount(SegmentGrammar, {
    props: { publicId: 'abcdefghijkl', mediaPublicId: 'm1' },
    attachTo: document.body,
    global: {
      stubs: {
        UiBaseIcon: true,
        NuxtLink: {
          props: ['to', 'custom'],
          computed: {
            href(this: { to: { path: string; query: Record<string, string> } }) {
              return `${this.to.path}?${new URLSearchParams(this.to.query)}`;
            },
          },
          template: '<slot :href="href" />',
        },
      },
    },
  });
  mounted.push(wrapper);
  await flushPromises();
  return wrapper;
}

type Wrapper = Awaited<ReturnType<typeof open>>;
const listed = (wrapper: Wrapper) => wrapper.findAll('[data-grammar]').map((row) => row.attributes('data-grammar'));
const marks = (wrapper: Wrapper) => wrapper.emitted('mark')?.at(-1)?.[0];
const events = (name: string) => capture.mock.calls.filter(([event]) => event === name).map(([, props]) => props);

beforeEach(() => {
  states.clear();
  query.value = {};
  user.isLoggedIn = true;
  user.userId = 'u1';
  for (const mock of [capture, navigateTo, openLoginModal, usage, loadSentenceGrammar, scrollIntoView])
    mock.mockReset();
  usage.mockResolvedValue({ day: today(), combos: ['tai|'], limit: 5, unlimited: false });
});

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount();
});

describe('what it lists', () => {
  test('keeps particles and plain endings behind a button that brings them back in sentence order', async () => {
    const wrapper = await open([WO, SHIMAU, KKE]);
    expect(listed(wrapper)).toEqual(['te-shimau', 'kke']);

    const basics = wrapper.get('[data-testid="segment-grammar-basics"]');
    expect(basics.text()).toBe('sentenceGrammar.basics {"n":1}');
    await basics.trigger('click');
    expect(listed(wrapper)).toEqual(['wo', 'te-shimau', 'kke']);
    expect(basics.attributes('aria-expanded')).toBe('true');
  });

  test('lists the basics outright when the sentence has nothing else', async () => {
    const wrapper = await open([WO]);
    expect(listed(wrapper)).toEqual(['wo']);
    expect(wrapper.find('[data-testid="segment-grammar-basics"]').exists()).toBe(false);
  });

  test('shows pattern, meaning and level, naming the points outside the JLPT', async () => {
    const wrapper = await open([SHIMAU, KKE]);
    expect(wrapper.get('[data-grammar="te-shimau"]').text()).toMatch(/〜てしまう\s*te-shimau meaning\s*N4/);
    expect(wrapper.get('[data-grammar="kke"]').text()).toContain('searchFilters.grammarLevelNonJlpt');
  });

  test('says so when the sentence has no grammar, and offers a retry when it could not be read', async () => {
    expect((await open([])).text()).toBe('sentenceGrammar.none');

    const failed = await open(new Error('down'));
    expect(failed.text()).toContain('sentenceGrammar.unavailable');
    loadSentenceGrammar.mockResolvedValue([SHIMAU]);
    await failed.get('button').trigger('click');
    await flushPromises();
    expect(listed(failed)).toEqual(['te-shimau']);
  });
});

test('brings the whole list into view once it is there', async () => {
  await open([SHIMAU]);
  expect(scrollIntoView).toHaveBeenCalledExactlyOnceWith({ behavior: 'auto', block: 'nearest' });
});

describe('what it marks in the sentence', () => {
  test('every listed point but the basics, and only the one pointed at or focused', async () => {
    const wrapper = await open([WO, SHIMAU, KKE]);
    const both = [
      { b: 4, e: 8 },
      { b: 8, e: 10 },
    ];
    expect(marks(wrapper)).toEqual(both);

    await wrapper.get('[data-grammar="kke"]').trigger('mouseenter');
    expect(marks(wrapper)).toEqual([{ b: 8, e: 10 }]);
    await wrapper.get('[data-grammar="kke"]').trigger('mouseleave');
    expect(marks(wrapper)).toEqual(both);

    await wrapper.get('[data-testid="segment-grammar-basics"]').trigger('click');
    await wrapper.get('[data-grammar="wo"]').trigger('focus');
    expect(marks(wrapper)).toEqual([{ b: 1, e: 2 }]);
  });
});

describe('picking a point', () => {
  test('searches it inside the scope the reader is in, and says the search came from a sentence', async () => {
    query.value = { media: 'm1', sort: 'random', uuid: 'x', grammar: 'たい' };
    const wrapper = await open([SHIMAU]);
    const row = wrapper.get('[data-grammar="te-shimau"]');
    expect(row.attributes('href')).toBe(
      `/es/search?${new URLSearchParams({ media: 'm1', sort: 'random', grammar: 'てしまう' })}`,
    );

    await row.trigger('click');
    await flushPromises();

    expect(navigateTo).toHaveBeenCalledWith({
      path: '/es/search',
      query: { media: 'm1', sort: 'random', grammar: 'てしまう' },
    });
    expect(useSearchFilterUsage().consume()).toMatchObject({ filter_keys_sentence: ['grammar'] });
    expect(events('sentence_grammar_picked')).toEqual([
      { grammar_point: 'te-shimau', level: 'N4', basic: false, outcome: 'searched' },
    ]);
  });

  test('leaves a new tab to the browser', async () => {
    const wrapper = await open([SHIMAU]);
    const click = new MouseEvent('click', { ctrlKey: true, bubbles: true, cancelable: true });
    wrapper.get('[data-grammar="te-shimau"]').element.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(false);
    expect(navigateTo).not.toHaveBeenCalled();
  });

  test('shows a signed-out reader the grammar, and asks them to sign in when they pick a point', async () => {
    user.isLoggedIn = false;
    user.userId = null;
    const wrapper = await open([SHIMAU]);
    expect(wrapper.text()).toContain('sentenceGrammar.hintSignIn');

    await wrapper.get('[data-grammar="te-shimau"]').trigger('click');
    await flushPromises();

    expect(openLoginModal).toHaveBeenCalledWith('grammar_combo');
    expect(navigateTo).not.toHaveBeenCalled();
    expect(events('sentence_grammar_picked')).toMatchObject([{ outcome: 'sign_in' }]);
  });

  test('says how many of today’s free searches are left, and leads to Plus once they are used', async () => {
    const wrapper = await open([SHIMAU]);
    expect(wrapper.get('[data-testid="segment-grammar-quota"]').text()).toContain('"remaining":4');

    const combos = ['a|', 'b|', 'c|', 'd|', 'e|'];
    usage.mockResolvedValue({ day: today(), combos, limit: 5, unlimited: false });
    const spent = await open([SHIMAU]);
    expect(spent.text()).toContain('searchFilters.grammarComboLockedPatreon');
    await spent.get('[data-grammar="te-shimau"]').trigger('click');
    await flushPromises();

    expect(navigateTo.mock.calls).toEqual([['/es/plus']]);
    expect(events('sentence_grammar_picked')).toMatchObject([{ outcome: 'plus' }]);
  });
});

describe('the page around it', () => {
  test('keeps Enter on a point from playing the focused card', async () => {
    const onPage = vi.fn();
    window.addEventListener('keydown', onPage);
    const wrapper = await open([SHIMAU]);
    const press = (key: string) =>
      wrapper
        .get('[data-grammar="te-shimau"]')
        .element.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));

    press('Enter');
    expect(onPage).not.toHaveBeenCalled();
    press('ArrowDown');
    expect(onPage).toHaveBeenCalledTimes(1);
    window.removeEventListener('keydown', onPage);
  });

  test('reports what the reader was shown once it opens', async () => {
    await open([WO, SHIMAU]);
    expect(events('sentence_grammar_opened')).toEqual([
      { segment_id: 'abcdefghijkl', media_id: 'm1', point_count: 2, basic_count: 1 },
    ]);
  });
});
