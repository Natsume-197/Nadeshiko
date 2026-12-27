// @vitest-environment happy-dom
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { nextTick, reactive } from 'vue';
import { createMemoryHistory, createRouter, RouterLink, useRoute, useRouter } from 'vue-router';
import { studyComponents, studyStubs } from '../../../test/study-components';
import { scene } from '../../../test/study-fixtures';
import { studyI18n } from '../../../test/study-i18n';
import { useStatsRequest } from '~/composables/useStatsRequest';
import type { ListenList } from '~/utils/studyListen';

const { capture } = vi.hoisted(() => ({ capture: vi.fn() }));
vi.mock('~/utils/posthogClient', () => ({ posthog: { capture } }));
vi.mock('~/utils/apiError', async (original) => ({
  ...(await original<typeof import('~/utils/apiError')>()),
  handleApiError: vi.fn(),
}));

const user = reactive({ userId: '7' as string | null, isLoggedIn: true });
vi.stubGlobal('definePageMeta', () => {});
vi.stubGlobal('useSeoMeta', () => {});
vi.stubGlobal('useI18n', () => studyI18n);
vi.stubGlobal('useFormat', () => ({ formatNumber: (value: number) => value.toLocaleString('en') }));
vi.stubGlobal('useLocalePath', () => (to: unknown) => to);
vi.stubGlobal('useRoute', useRoute);
vi.stubGlobal('useRouter', useRouter);
vi.stubGlobal('userStore', () => user);
vi.stubGlobal('useStatsRequest', useStatsRequest);
vi.stubGlobal('usePostHog', () => undefined);
vi.stubGlobal('useYoutubeSegmentPlayer', () => ({ stop: () => {} }));
/** Everything plays at once. */
vi.stubGlobal(
  'Audio',
  class extends Audio {
    override get readyState() {
      return 4;
    }
    override play = async () => {};
  },
);

import Listen from './listen.vue';
import { usePlayerStore } from '~/stores/player';

let player: ReturnType<typeof usePlayerStore>;

/** Words of three scenes of two seconds each. */
const listOf = (count: number, more: Partial<ListenList> = {}): ListenList => ({
  words: Array.from({ length: count }, (_, i) => ({
    key: `${i}:かな:reading`,
    headword: `語${i}`,
    reading: null,
    furigana: null,
    meaning: `word ${i}`,
    scenes: [1, 2, 3].map((n) => scene(`scene-${i}-${n}`)),
  })),
  total: count,
  isToday: true,
  ...more,
});

let served: Record<string, ListenList | undefined>;
let asked: string[];
/** What the server waits for before it answers. */
let ready: Promise<void>;
let page: VueWrapper;
const router = createRouter({
  history: createMemoryHistory(),
  routes: ['/study', '/study/listen'].map((path) => ({ path, component: { template: '<i />' } })),
});
const global = {
  plugins: [router],
  components: studyComponents,
  stubs: { ...studyStubs, NuxtLink: RouterLink, StudyNav: true, StudyFilesComing: true },
};
const at = (testId: string) => page.find(`[data-testid="study-listen-${testId}"]`);
const start = () => at('start');
const word = (index: number) => at(`${index}:かな:reading`);
const heading = () => page.find('h2').text();
const heard = () => [player.currentResult?.segment.publicId, player.isPlaying];

async function visit(address = '/study/listen') {
  await router.push(address);
  page = mount(Listen, { attachTo: document.body, global });
  await flushPromises();
}

beforeEach(() => {
  player = usePlayerStore();
  served = { today: listOf(20), tomorrow: listOf(3), slipping: listOf(0) };
  asked = [];
  ready = Promise.resolve();
  user.userId = '7';
  localStorage.clear();
  capture.mockClear();
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
  vi.stubGlobal('$fetch', async (_: string, { query }: { query: { words: string; locale: string } }) => {
    asked.push(`${query.words} ${query.locale}`);
    await ready;
    const list = served[query.words];
    if (!list) throw new Error('no connection');
    return list;
  });
});
afterEach(() => {
  player.hidePlayer();
  page.unmount();
});

test('plays a scene of each word, one after another, from a press', async () => {
  await visit();
  expect(asked).toEqual(['today en']);
  expect(heading()).toBe('20 words · 3 min');
  await start().trigger('click');
  await flushPromises();

  expect(player.playlist).toHaveLength(20);
  expect(heard()).toEqual(['scene-0-1', true]);
  expect(player.isImmersive).toBe(true);
  expect(player.currentResult?.studiedWord).toMatchObject({ headword: '語0', meaning: 'word 0' });
  expect(capture.mock.calls).toEqual([['study_listen_started', { words: 20, scenes: 1, which: 'today' }]]);
  expect(word(0).attributes('aria-current')).toBe('true');
  expect(start().text()).toBe('Pause');

  // The mark goes with the ear, and the player finds the word on the page by the scene it plays.
  player.next();
  await flushPromises();
  expect(word(0).attributes('aria-current')).toBeUndefined();
  expect(word(1).attributes('aria-current')).toBe('true');
  expect(document.getElementById('scene-1-1')?.contains(word(1).element)).toBe(true);
});

test('says how long it takes with one, two or three scenes, and remembers how many', async () => {
  await visit();
  const lengths = async () => {
    const said: string[] = [];
    for (const scenes of ['1', '2', '3']) {
      await at('scenes').setValue(scenes);
      said.push(heading());
    }
    return said;
  };
  // 20 words, twice each, two seconds and as much to think: 160 seconds.
  expect(await lengths()).toEqual(['20 words · 3 min', '20 words · 5 min', '20 words · 8 min']);

  player.setPlaybackRate(0.5);
  await nextTick();
  expect(await lengths()).toEqual(['20 words · 5 min', '20 words · 11 min', '20 words · 16 min']);
  player.setPlaybackRate(1);
  page.unmount();
  await visit();
  await start().trigger('click');
  await flushPromises();
  expect(player.playlist.slice(0, 4).map(({ segment }) => segment.publicId)).toEqual([
    'scene-0-1',
    'scene-0-2',
    'scene-0-3',
    'scene-1-1',
  ]);
  expect(capture).toHaveBeenLastCalledWith('study_listen_started', { words: 20, scenes: 3, which: 'today' });
});

test('starts at the word that is pressed, and then goes to any other without counting again', async () => {
  await visit();
  await at('scenes').setValue('2');
  await word(4).trigger('click');
  await flushPromises();
  expect(heard()).toEqual(['scene-4-1', true]);

  player.toggleImmersive();
  await word(2).trigger('click');
  await flushPromises();
  expect(heard()).toEqual(['scene-2-1', true]);
  expect(player.isImmersive).toBe(false);
  expect(capture).toHaveBeenCalledOnce();
});

test('stops and goes on where it was, also after coming back to the page', async () => {
  await visit();
  await word(5).trigger('click');
  await flushPromises();
  await start().trigger('click');
  expect([start().text(), ...heard()]).toEqual(['Listen', 'scene-5-1', false]);

  page.unmount();
  await visit();
  expect(word(5).attributes('aria-current')).toBe('true');
  await start().trigger('click');
  await flushPromises();
  expect([start().text(), ...heard()]).toEqual(['Pause', 'scene-5-1', true]);

  // Another choice is another list, that starts from its first word.
  await at('scenes').setValue('2');
  expect(start().text()).toBe('Listen');
  expect(word(5).attributes('aria-current')).toBeUndefined();
  await start().trigger('click');
  await flushPromises();
  expect(heard()).toEqual(['scene-0-1', true]);
});

test('has the words of tomorrow and the ones that are often forgotten', async () => {
  await visit();
  await at('which').setValue('Tomorrow');
  await flushPromises();
  expect(router.currentRoute.value.query).toEqual({ words: 'tomorrow' });
  expect(heading()).toBe('3 words · 1 min');

  // What is there stays until the other list comes, and cannot be played as if it were that one.
  let answer = () => {};
  ready = new Promise((resolve) => (answer = resolve));
  await at('which').setValue('Often forgotten');
  await flushPromises();
  expect(heading()).toBe('3 words · 1 min');
  expect(start().attributes('disabled')).toBeDefined();
  answer();
  await flushPromises();
  expect(at('empty').text()).toBe('You do not forget any word often.');
  expect(asked).toEqual(['today en', 'tomorrow en', 'slipping en']);

  page.unmount();
  await visit('/study/listen?words=tomorrow');
  expect(asked.at(-1)).toBe('tomorrow en');
});

test('has the words of the day before until they study', async () => {
  served.today = listOf(20, { isToday: false });
  await visit();

  expect(
    at('which')
      .findAll('option')
      .map((option) => option.text()),
  ).toEqual(['Latest', 'Got away', 'Tomorrow', 'Often forgotten']);
});

test('says which words are left out, and why', async () => {
  served = {
    today: listOf(18, { total: 20 }),
    tomorrow: listOf(60, { total: 4235 }),
    slipping: listOf(0, { total: 3 }),
  };
  await visit();
  expect(heading()).toBe('18 words · 2 min');
  expect(page.text()).toContain('2 words have no scene yet');

  await at('which').setValue('Tomorrow');
  await flushPromises();
  expect(heading()).toBe('The first 60 of 4,235 words · 8 min');
  expect(page.text()).not.toContain('no scene');

  await at('which').setValue('Often forgotten');
  await flushPromises();
  expect(at('empty').text()).toBe('3 words have no scene yet');
});

test('leads to the cards before there is anything to hear, and tries again when it could not be read', async () => {
  served.today = undefined;
  await visit();
  expect(page.text()).toContain('This could not be loaded');

  served.today = listOf(0);
  await page.find('.stats-retry button').trigger('click');
  await flushPromises();
  expect(at('empty').text()).toContain('The words you review will be here to listen to.');
  expect(at('empty').find('a').attributes('href')).toBe('/study');
});

test('leaves with the reader who signs out', async () => {
  await visit();
  user.userId = null;
  await flushPromises();

  expect(router.currentRoute.value.path).toBe('/study');
  expect(start().exists()).toBe(false);
});
