// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { expect, test, vi } from 'vitest';
import { reactive } from 'vue';
import Studio from './studio.vue';

test('Studio renders the child page without repeating the site navigation', () => {
  const meta = vi.fn();
  const navigate = vi.fn();
  const route = reactive({ path: '/es/studio/card-health/' });
  vi.stubGlobal('definePageMeta', meta);
  const seo = vi.fn();
  vi.stubGlobal('useSeoMeta', seo);
  vi.stubGlobal('useI18n', () => ({ t: String }));
  vi.stubGlobal('useRoute', () => route);
  vi.stubGlobal('userStore', () => ({ userId: 1 }));
  vi.stubGlobal('navigateTo', navigate);
  const page = mount(Studio, { global: { stubs: { NuxtPage: true } } });
  expect(meta.mock.calls[0]?.[0].layout).toBeUndefined();
  expect(page.find('nuxt-page-stub').exists()).toBe(true);
  expect(page.find('nav, a, button, form').exists()).toBe(false);
  const redirect = meta.mock.calls[0]?.[0].middleware.at(-1);
  redirect({ path: '/es/studio/', query: { q: '雨' }, hash: '#words' });
  expect(navigate).toHaveBeenCalledWith(
    { path: '/es/studio/vocabulary', query: { q: '雨' }, hash: '#words' },
    { replace: true },
  );
  navigate.mockClear();
  redirect(route);
  expect(navigate).not.toHaveBeenCalled();
  const title = seo.mock.calls[0]?.[0].title;
  expect(title()).toBe('mining.tabs.leeches · Nadeshiko Studio');
  route.path = '/es/studio/vocabulary';
  expect(title()).toBe('accountSettings.tabs.vocabulary · Nadeshiko Studio');
  page.unmount();
  vi.unstubAllGlobals();
});
