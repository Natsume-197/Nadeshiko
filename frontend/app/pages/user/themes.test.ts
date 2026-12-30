// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { beforeEach, expect, test, vi } from 'vitest';
import { reactive, ref } from 'vue';

/** The old address of the themes ends in the settings, with their window open. */
const navigateTo = vi.fn();
const route = reactive({ hash: '' });
const isThemeWindowOpen = ref(false);
let redirect: () => unknown;
vi.stubGlobal('navigateTo', navigateTo);
vi.stubGlobal('useRoute', () => route);
vi.stubGlobal('useLocalePath', () => (path: string) => `/es${path}`);
vi.stubGlobal('useThemeWindow', () => isThemeWindowOpen);
vi.stubGlobal('defineNuxtRouteMiddleware', (middleware: unknown) => middleware);
vi.stubGlobal('definePageMeta', (meta: { middleware: typeof redirect }) => {
  redirect = meta.middleware;
});
vi.mock('~/components/user/GeneralSettings.vue', () => ({ default: { template: '<div />' } }));

import Settings from './settings.vue';
import Themes from './themes.vue';

beforeEach(() => {
  navigateTo.mockClear();
  isThemeWindowOpen.value = false;
});

test('it goes to the settings, saying what to open', () => {
  mount(Themes);
  redirect();
  expect(navigateTo).toHaveBeenCalledWith({ path: '/es/user/settings', hash: '#themes' }, { replace: true });
});

test('which open the window, once', () => {
  route.hash = '#themes';
  mount(Settings);
  expect(isThemeWindowOpen.value).toBe(true);
  expect(navigateTo).toHaveBeenCalledWith('/es/user/settings', { replace: true });
});

test('and do not open it otherwise', () => {
  route.hash = '';
  mount(Settings);
  expect(isThemeWindowOpen.value).toBe(false);
  expect(navigateTo).not.toHaveBeenCalled();
});
