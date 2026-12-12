// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, test, expect, beforeEach, vi } from 'vitest';

const navigateTo = vi.fn((path: string, _options?: Record<string, unknown>) => path);
type Route = { path: string; query: Record<string, string>; hash: string };
let redirect: (to: Route) => unknown;
let signedIn = true;

vi.stubGlobal('navigateTo', navigateTo);
vi.stubGlobal('userStore', () => ({ isLoggedIn: signedIn }));
vi.stubGlobal('useLocalePath', () => (p: string) => `/es${p}`);
vi.stubGlobal('defineNuxtRouteMiddleware', (fn: unknown) => fn);
vi.stubGlobal('definePageMeta', (meta: { middleware: typeof redirect }) => {
  redirect = meta.middleware;
});

import MiningRedirect from '../mining/[...slug].vue';
import MiningIndex from '../mining/index.vue';

beforeEach(() => {
  vi.clearAllMocks();
  signedIn = true;
});

describe('legacy mining bookmarks', () => {
  test.each([
    ['', 'vocabulary'],
    ['/vocabulary', 'vocabulary'],
    ['/leeches/', 'leeches'],
    ['/anki', 'sync'],
    ['/preferences', 'mining-preferences'],
    ['/dictionaries', 'dictionaries'],
    ['/unknown', 'vocabulary'],
  ])('preserves locale, query and hash for /mining%s', (suffix, target) => {
    const wrapper = mount(suffix ? MiningRedirect : MiningIndex);
    const query = { deck: 'Japanese' };
    redirect({ path: `/es/mining${suffix}`, query, hash: '#fields' });
    expect(navigateTo).toHaveBeenCalledWith({ path: `/es/user/${target}`, query, hash: '#fields' }, { replace: true });
    wrapper.unmount();
  });

  test('guests keep the intro until login', () => {
    signedIn = false;
    const wrapper = mount(MiningRedirect);
    redirect({ path: '/es/mining/leeches', query: {}, hash: '' });
    expect(navigateTo).not.toHaveBeenCalled();
    wrapper.unmount();
  });
});
