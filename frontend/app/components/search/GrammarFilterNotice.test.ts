// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { enableAutoUnmount, mount } from '@vue/test-utils';
import GrammarFilterNotice from './GrammarFilterNotice.vue';
import type { SearchableGrammarPoint } from '~/utils/grammar';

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

beforeEach(() => {
  vi.stubGlobal('useI18n', () => ({ t: (key: string, params?: { pattern: string }) => params?.pattern ?? key }));
  vi.stubGlobal('useLocalePath', () => (path: string) => `/en${path}`);
});

function render(slugs: string[]) {
  return mount(GrammarFilterNotice, {
    props: { slugs, catalog: new Map([[point.searchSlug, point]]) },
    global: { stubs: { UiBaseIcon: true, NuxtLink: { props: ['to'], template: '<a :href="to"><slot /></a>' } } },
  });
}

test('links a search alias to its lesson and removes that active filter', async () => {
  const wrapper = render(['da']);
  expect(wrapper.get('a').text()).toBe('です');
  expect(wrapper.get('a').attributes('href')).toBe('/en/grammar/%E3%81%A7%E3%81%99');
  expect(wrapper.get('button').attributes('aria-label')).toBe('です');
  await wrapper.get('button').trigger('click');
  expect(wrapper.emitted('remove')).toEqual([['da']]);
});

test('keeps an unknown filter visible and removable before the catalog arrives', async () => {
  const wrapper = render(['unknown']);
  expect(wrapper.text()).toContain('unknown');
  expect(wrapper.find('a').exists()).toBe(false);
  expect(wrapper.get('button').attributes('aria-label')).toBe('unknown');
  await wrapper.get('button').trigger('click');
  expect(wrapper.emitted('remove')).toEqual([['unknown']]);
});

test('hides the notice when the final filter is removed', async () => {
  const wrapper = render(['da']);
  await wrapper.setProps({ slugs: [] });
  expect(wrapper.find('[data-testid="grammar-filter-notice"]').exists()).toBe(false);
});
