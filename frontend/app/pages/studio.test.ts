// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { expect, test, vi } from 'vitest';
import { reactive } from 'vue';
import Studio from './studio.vue';

test('Studio shares the site layout and keeps localized tabs and vocabulary actions', async () => {
  const meta = vi.fn();
  const navigate = vi.fn();
  const route = reactive({ path: '/es/studio/kanji/' });
  vi.stubGlobal('definePageMeta', meta);
  vi.stubGlobal('useSeoMeta', vi.fn());
  vi.stubGlobal('useI18n', () => ({ t: String }));
  vi.stubGlobal('useLocalePath', () => (path: string) => '/es' + path);
  vi.stubGlobal('useRoute', () => route);
  vi.stubGlobal('userStore', () => ({ userId: 1 }));
  vi.stubGlobal('navigateTo', navigate);
  const page = mount(Studio, {
    global: {
      stubs: {
        NuxtPage: true,
        UiBaseIcon: true,
        NuxtLink: { props: ['to'], template: '<a :href="to"><slot/></a>' },
      },
    },
  });
  expect(meta.mock.calls[0]?.[0].layout).toBeUndefined();
  expect(page.findAll('nav a')).toHaveLength(4);
  const redirect = meta.mock.calls[0]?.[0].middleware.at(-1);
  redirect({ path: '/es/studio/', query: { q: '雨' }, hash: '#words' });
  expect(navigate).toHaveBeenCalledWith(
    { path: '/es/studio/vocabulary', query: { q: '雨' }, hash: '#words' },
    { replace: true },
  );
  navigate.mockClear();
  redirect(route);
  expect(navigate).not.toHaveBeenCalled();
  expect(page.get('nav [aria-current="page"]').attributes('href')).toBe('/es/studio/kanji');
  await page.get('button').trigger('click');
  expect(page.get('button').attributes('aria-expanded')).toBe('true');
  await page.get('input').setValue(' 鼓動 ');
  await page.get('form').trigger('submit');
  expect(navigate).toHaveBeenCalledWith({ path: '/es/studio/vocabulary', query: { q: '鼓動' } });
  route.path = '/es/studio/vocabulary';
  await flushPromises();
  expect(page.get('nav [aria-current="page"]').attributes('href')).toBe(route.path);
  expect(page.find('form').exists()).toBe(false);
  page.unmount();
  vi.unstubAllGlobals();
});
