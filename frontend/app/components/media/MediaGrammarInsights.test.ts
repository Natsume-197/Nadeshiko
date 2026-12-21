// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { ref } from 'vue';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import MediaGrammarInsights from './MediaGrammarInsights.vue';

const gateFor = vi.fn();
const navigate = vi.fn();
const login = vi.fn();
const refresh = vi.fn();
const points = [
  ['te-iru', 'ている', 'N5'],
  ['wake', 'わけ', 'N3'],
  ['hazu', 'はず', 'N4'],
  ['dake', 'だけ', 'N5'],
  ['koso', 'こそ', 'N3'],
  ['yue', 'ゆえ', 'N1'],
  ['slang', 'じゃん', 'NON_JLPT'],
].map(([slug, pattern, level]) => ({
  slug,
  searchSlug: slug,
  level,
  pattern,
  name: pattern,
  meaning: '',
  sentences: 999,
}));
const counts = points.map(({ slug }, index) => ({ slug, count: [5, 10, 1, 1, 2, 1, 1][index] }));
vi.mock('~/composables/useGrammarAccess', async (original) => ({
  ...(await original<typeof import('~/composables/useGrammarAccess')>()),
  useGrammarAccess: () => ({ gateFor, refresh }),
}));
vi.mock('~/composables/useSearchGrammarCatalog', () => ({
  useSearchGrammarCatalog: () => ({
    load: vi.fn(),
    failed: ref(false),
    loaded: ref(true),
    bySlug: ref(new Map(points.map((p) => [p.slug, p]))),
  }),
}));

function show() {
  return mount(MediaGrammarInsights, { props: { publicId: '123456789abc' } });
}

beforeEach(() => {
  vi.resetAllMocks();
  window.localStorage.clear();
  vi.stubGlobal('useI18n', () => ({ locale: ref('en'), t: (key: string) => key }));
  vi.stubGlobal('useFormat', () => ({ formatNumber: String }));
  vi.stubGlobal('useLocalePath', () => (path: string) => `/es${path}`);
  vi.stubGlobal('useLoginModal', () => ({ openLoginModal: login }));
  vi.stubGlobal('navigateTo', navigate);
  vi.stubGlobal('useFetch', () => ({
    data: ref({ sentences: 13, counts, uniqueKanji: 42 }),
    error: ref(null),
    refresh,
  }));
});
afterEach(() => vi.unstubAllGlobals());

test('uses local frequencies, excludes non-JLPT from percentages and scopes searches to this title', async () => {
  const wrapper = show();
  expect(wrapper.emitted('figures')?.[0]).toEqual([{ id: '123456789abc', grammar: 7, kanji: 42 }]);
  const rows = wrapper.findAll('[data-grammar]');
  expect(rows).toHaveLength(5);
  expect(wrapper.findAll('.grammar-strip .grammar-point')).toHaveLength(5);
  expect(wrapper.get('.grammar-toggle').attributes('aria-controls')).toBe(
    wrapper.get('.grammar-strip').element.parentElement?.id,
  );
  expect(rows[0]!.text()).toContain('10');
  const n3 = wrapper.findAll('button').find((button) => button.text().startsWith('N3'))!;
  expect(n3.text()).toBe('N3');
  await n3.trigger('click');
  expect(wrapper.findAll('[data-grammar]').map((row) => row.attributes('data-grammar'))).toEqual(['wake', 'koso']);
  await wrapper.get('[data-grammar="wake"]').trigger('click');
  expect(navigate).toHaveBeenCalledWith({ path: '/es/search', query: { media: '123456789abc', grammar: 'わけ' } });
  await n3.trigger('click');
  await wrapper.get('[aria-expanded="false"]').trigger('click');
  expect(wrapper.findAll('[data-grammar]')).toHaveLength(7);
  await wrapper.get('input').setValue('teiru');
  expect(wrapper.findAll('[data-grammar]')).toHaveLength(1);
  expect(wrapper.get('[data-grammar]').text()).toContain('ている');
  wrapper.unmount();
});

test('checks grammar access before opening a search', async () => {
  const wrapper = show();
  gateFor.mockReturnValueOnce('locked-sign-in').mockReturnValue('locked-patreon');
  await wrapper.get('[data-grammar="wake"]').trigger('click');
  expect(login).toHaveBeenCalledWith('grammar_combo');
  expect(navigate).not.toHaveBeenCalled();
  await wrapper.get('[data-grammar="wake"]').trigger('click');
  expect(navigate).toHaveBeenCalledWith('/es/plus');
  wrapper.unmount();
});

test('omits empty results and offers retry on failure', async () => {
  const error = ref<Error | null>(null);
  vi.stubGlobal('useFetch', () => ({ data: ref({ counts: [] }), error, refresh }));
  const wrapper = show();
  expect(wrapper.find('section').exists()).toBe(false);
  error.value = new Error('offline');
  await wrapper.vm.$nextTick();
  await wrapper.get('button').trigger('click');
  expect(refresh).toHaveBeenCalledOnce();
  wrapper.unmount();
});

test('remembers the level and keeps the distribution on the statistics page', async () => {
  const wrapper = show();
  expect(wrapper.text()).not.toContain('mediaGrammar.distribution');
  await wrapper
    .findAll('button')
    .find((button) => button.text() === 'N3')!
    .trigger('click');
  await wrapper.vm.$nextTick();
  wrapper.unmount();
  const second = mount(MediaGrammarInsights, { props: { publicId: 'abcdefghijkl', statistics: true } });
  await second.vm.$nextTick();
  expect(second.text()).toContain('mediaGrammar.distribution');
  expect(second.get('button[aria-pressed="true"]').text()).toContain('60%');
  expect(second.findAll('[data-grammar]')).toHaveLength(2);
  second.unmount();
});

test('a missing preferred level falls back to all without overwriting the preference', async () => {
  window.localStorage.setItem('media-grammar-level', 'N2');
  const wrapper = show();
  await wrapper.vm.$nextTick();
  expect(wrapper.findAll('[data-grammar]')).toHaveLength(5);
  expect(window.localStorage.getItem('media-grammar-level')).toBe('N2');
  wrapper.unmount();
});
