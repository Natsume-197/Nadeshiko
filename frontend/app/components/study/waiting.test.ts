// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises, mount, RouterLinkStub } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { reactive, ref } from 'vue';
import { studyI18n, studyI18nPlugin } from '../../../test/study-i18n';
import { useStudyWaiting } from '~/composables/useStudyWaiting';
import type { StudyGlance } from '~/utils/study';
import { sendChange } from '~/utils/studyChanges';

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

import HomeRing from './home/Ring.vue';
import HeaderLink from './HeaderLink.vue';
import HomeStrip from './HomeStrip.vue';

const glance: StudyGlance = { minutes: 24, due: 1148, fresh: 1, done: 0 };
let served: StudyGlance | null;
/** What the server is saving, until it is called. */
let save: (() => void) | undefined;
const fetch = vi.fn(async (_path: string) => ({ waiting: served }));
vi.stubGlobal('$fetch', (path: string) =>
  path === '/reviews' ? new Promise<void>((resolve) => (save = resolve)) : fetch(path),
);

enableAutoUnmount(afterEach);
afterEach(() => vi.useRealTimers());

const global = {
  plugins: [studyI18nPlugin],
  components: { NuxtLink: RouterLinkStub, StudyHomeRing: HomeRing },
  stubs: { UiBaseIcon: true },
};
async function show(more: Partial<StudyGlance> | null = {}) {
  served = more && { ...glance, ...more };
  const header = mount(HeaderLink, { global });
  const strip = mount(HomeStrip, { global });
  await flushPromises();
  return { header, strip };
}
const start = (strip: Awaited<ReturnType<typeof show>>['strip']) => strip.findComponent(RouterLinkStub).props('to');

beforeEach(() => {
  localStorage.clear();
  states.clear();
  fetch.mockClear();
  user.userId = '7';
  user.isLoggedIn = true;
  route.path = '/en/search';
});

describe('what waits today, outside the study area', () => {
  test('is counted in the header, said in minutes on hover, and with a way to begin on the home page', async () => {
    const { header, strip } = await show();
    expect(header.text()).toBe('Learn99+');
    expect(header.attributes('title')).toContain('24 min');
    expect(strip.text()).toContain('24 min of review today');
    expect(strip.text()).toContain('1 new word1,148 to review');
    expect(start(strip)).toBe('/en/srs/learn');
  });

  test('who does not study sees the way to it, and nothing to do', async () => {
    const { header, strip } = await show(null);
    expect(header.text()).toBe('Learn');
    expect(strip.text()).toBe('');
  });

  test('with nothing left, the way to the study area stays', async () => {
    const { header, strip } = await show({ minutes: 0, due: 0, fresh: 0 });
    expect(header.text()).toBe('Learn');
    expect(strip.find('section').exists()).toBe(false);
  });

  test('after a long break it does not begin with the total', async () => {
    const { header, strip } = await show({ minutes: null });
    expect(header.attributes('title')).not.toMatch(/min/);
    expect(strip.text()).not.toMatch(/\d/);
    expect(strip.find('[role="img"]').exists()).toBe(false);
    expect(start(strip)).toBe('/en/srs');
  });

  describe('goes on as the reader goes from page to page', () => {
    const goTo = async (path: string) => {
      vi.advanceTimersByTime(60_000);
      route.path = path;
      await flushPromises();
    };
    beforeEach(() => void vi.useFakeTimers({ toFake: ['Date'] }));

    test('and is asked again only once something was done, or after a while', async () => {
      const { header } = await show();
      await goTo('/en/media');
      await goTo('/en/srs');
      expect(fetch).toHaveBeenCalledTimes(1);

      const answer = sendChange('/reviews', {});
      save?.();
      await answer;
      served = { ...glance, minutes: 3 };
      await goTo('/en/media');
      expect(fetch).toHaveBeenCalledTimes(2);
      expect(header.attributes('title')).toContain('3 min');

      vi.advanceTimersByTime(10 * 60_000);
      await goTo('/en/search');
      expect(fetch).toHaveBeenCalledTimes(3);
    });

    test('and says what the study area shows at once, not what the server said before it had all of it', async () => {
      const { header, strip } = await show({ due: 12, fresh: 0 });
      expect(header.text()).toBe('Learn12');
      useStudyWaiting().tell({ due: 7, fresh: 2, minutes: 1, done: 3 });
      await flushPromises();
      expect(header.text()).toBe('Learn9');
      expect(strip.text()).toContain('2 new words7 to review');
      expect(strip.get('[role="img"]').attributes('aria-label')).toBe('3 of 12 done');
      expect(strip.get('.day-ring__done').attributes('stroke-dasharray')).toBe('25 100');
      // Before the first card the ring has already begun, and only the ring.
      useStudyWaiting().tell({ due: 7, fresh: 2, minutes: 1, done: 0 });
      await flushPromises();
      expect(strip.get('.day-ring__done').attributes('stroke-dasharray')).toBe('1 100');
      expect(strip.get('[role="img"]').attributes('aria-label')).toBe('0 of 9 done');

      // The last answer is on its way as they go.
      void sendChange('/reviews', {});
      await goTo('/en/media');
      expect(header.text()).toBe('Learn9');
      served = { ...glance, due: 7, fresh: 2 };
      save?.();
      await goTo('/en/search');
      expect(header.text()).toBe('Learn9');
    });
  });

  test('comes with the page, and is asked again only once something is done, whatever the clock of the server says', async () => {
    states.set('nd-study-waiting', ref({ ...glance, due: 5, fresh: 0 }));
    states.set('nd-study-waiting-for', ref({ reader: '7', at: Date.now() + 5 * 60_000 }));
    const { header } = await show();
    expect(header.text()).toBe('Learn5');
    expect(fetch).not.toHaveBeenCalled();
    await new Promise((resolve) => setTimeout(resolve, 5));
    const answer = sendChange('/reviews', {});
    save?.();
    await answer;
    route.path = '/en/media';
    await flushPromises();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  test('is of the reader who is signed in', async () => {
    const { header } = await show();
    served = null;
    user.userId = '8';
    await flushPromises();
    expect(header.text()).toBe('Learn');
    user.isLoggedIn = false;
    user.userId = null;
    await flushPromises();
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});
