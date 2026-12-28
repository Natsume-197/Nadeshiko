// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises, mount, RouterLinkStub } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { reactive, ref } from 'vue';
import { studyI18n } from '../../../test/study-i18n';
import { useStudyWaiting } from '~/composables/useStudyWaiting';
import type { StudyGlance } from '~/utils/study';

const user = reactive({ userId: '7' as string | null, isLoggedIn: true });
const route = reactive({ path: '/en/search' });
const states = new Map<string, ReturnType<typeof ref>>();
vi.stubGlobal('useState', (key: string, init: () => unknown) => {
  if (!states.has(key)) states.set(key, ref(init()));
  return states.get(key);
});
vi.stubGlobal('userStore', () => user);
vi.stubGlobal('useRoute', () => route);
vi.stubGlobal('useI18n', () => studyI18n);
vi.stubGlobal('useFormat', () => ({ formatNumber: (value: number) => value.toLocaleString('en') }));
vi.stubGlobal('useLocalePath', () => (path: string) => `/en${path}`);
vi.stubGlobal('useStudyWaiting', useStudyWaiting);

import HeaderLink from './HeaderLink.vue';
import HomeStrip from './HomeStrip.vue';

const glance: StudyGlance = { minutes: 24, due: 1148, fresh: 1, picture: '/p.webp' };
let served: StudyGlance | null;
const fetch = vi.fn(async (_path: string) => ({ waiting: served }));
vi.stubGlobal('$fetch', fetch);

enableAutoUnmount(afterEach);
afterEach(() => vi.useRealTimers());

const global = { components: { NuxtLink: RouterLinkStub }, stubs: { UiBaseIcon: true } };
async function show(more: Partial<StudyGlance> | null = {}) {
  served = more && { ...glance, ...more };
  // The header has it twice, for phones and for the rest.
  const [header] = [mount(HeaderLink, { global }), mount(HeaderLink, { global })];
  const strip = mount(HomeStrip, { global });
  await flushPromises();
  return { header, strip };
}
const start = (strip: Awaited<ReturnType<typeof show>>['strip']) => strip.findComponent(RouterLinkStub).props('to');

beforeEach(() => {
  states.clear();
  fetch.mockClear();
  user.userId = '7';
  user.isLoggedIn = true;
  route.path = '/en/search';
});

describe('what waits today, outside the study area', () => {
  test('is counted in the header, said in minutes on hover, and with a way to begin on the home page', async () => {
    const { header, strip } = await show();
    expect(header.text()).toBe('Review99+');
    expect(header.attributes('title')).toContain('24 min');
    expect(strip.text()).toContain('24 min of review today');
    expect(strip.text()).toContain('1 new word · 1,148 to review');
    expect(start(strip)).toBe('/en/study/review');
  });

  test('who does not study sees the way to it, and nothing to do', async () => {
    const { header, strip } = await show(null);
    expect(header.text()).toBe('Review');
    expect(strip.text()).toBe('');
  });

  test('with nothing left, the way to the study area stays', async () => {
    const { header, strip } = await show({ minutes: 0, due: 0, fresh: 0 });
    expect(header.text()).toBe('Review');
    expect(strip.find('section').exists()).toBe(false);
  });

  test('after a long break it does not begin with the total', async () => {
    const { header, strip } = await show({ minutes: null });
    expect(header.attributes('title')).not.toMatch(/min/);
    expect(strip.text()).not.toMatch(/\d/);
    expect(start(strip)).toBe('/en/study');
  });

  test('is asked again after studying, not on every page', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { header } = await show();
    route.path = '/en/media';
    await flushPromises();
    expect(fetch).toHaveBeenCalledTimes(1);

    route.path = '/en/study/review';
    await flushPromises();
    served = { ...glance, minutes: 3 };
    vi.advanceTimersByTime(60_000);
    route.path = '/en/media';
    await flushPromises();
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(header.attributes('title')).toContain('3 min');
  });

  test('is of the reader who is signed in', async () => {
    const { header } = await show();
    served = null;
    user.userId = '8';
    await flushPromises();
    expect(header.text()).toBe('Review');
    user.isLoggedIn = false;
    user.userId = null;
    await flushPromises();
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});
