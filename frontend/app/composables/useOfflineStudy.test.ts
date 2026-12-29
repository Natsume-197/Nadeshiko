// @vitest-environment happy-dom
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { studyDayOf } from '@brigadasos/nadeshiko-shared/studyDay';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { reactive, ref } from 'vue';
import { stubCaches } from '../../test/browser-caches';
import { importedByNuxt, studyComponents, studyStubs } from '../../test/study-components';
import { NOON, reviewSchedule, RULES, settings, studyCard } from '../../test/study-fixtures';
import { studyI18n } from '../../test/study-i18n';
import Offline from '~/components/study/settings/Offline.vue';
import type { StudyAnswer } from '~/utils/study';
import { offlineAccount } from '~/utils/studyDevice';
import { loadPlan } from '~/utils/studyOffline';
import { StudyOutbox } from '~/utils/studyQueue';
import { useOfflineStudy } from './useOfflineStudy';
import * as ownWays from './useOwnWays';

/** The switch of the settings with what it does to the device. Only the server and the browser's caches are doubles. */

vi.mock('~/utils/posthogClient', () => ({ posthog: { capture: vi.fn() } }));
vi.mock('~/utils/reportError', () => ({ reportError: vi.fn() }));
vi.mock('~/utils/studyOffline', async (importOriginal) => ({
  ...(await importOriginal<typeof import('~/utils/studyOffline')>()),
  keepOfflinePage: vi.fn(async () => {}),
}));

const TODAY = studyDayOf(NOON, RULES.timeZone, RULES.dayStartHour);
const account = reactive({
  userId: '7' as string | null,
  isImpersonating: false,
  preferences: { mediaNameLanguage: 'JAPANESE' },
});
let state: Map<string, ReturnType<typeof ref>>;
importedByNuxt(ownWays);
vi.stubGlobal('userStore', () => account);
vi.stubGlobal('useI18n', () => studyI18n);
vi.stubGlobal('useLocalePath', () => (path: string) => `/es${path}`);
vi.stubGlobal('useFormat', () => ({ formatNumber: String }));
vi.stubGlobal('useOfflineStudy', useOfflineStudy);
vi.stubGlobal('useState', (key: string, init: () => unknown) => {
  if (!state.has(key)) state.set(key, ref(init()));
  return state.get(key);
});

const plan = (count: number) => ({
  cards: Array.from({ length: count }, (_, n) => ({
    ...studyCard(`${n}:たべる:reading`, { schedule: reviewSchedule() }),
    day: TODAY,
  })),
  days: [0, 1, 2].map((n) => ({ day: TODAY + n, rooms: {}, fresh: { 1: 5 } })),
  decks: [],
  load: [],
  settings: settings(),
  rules: RULES,
  today: TODAY,
  now: NOON,
});
let calls: Array<{ url: string; body: unknown }>;
let ahead: () => Promise<unknown>;
let picture: () => Promise<Response>;

const page: { now: VueWrapper | null } = { now: null };
async function open() {
  page.now?.unmount();
  state = new Map();
  page.now = mount(Offline, { global: { components: studyComponents, stubs: studyStubs } });
  await flushPromises();
  return page.now;
}
const at = (id: string) => (page.now as VueWrapper).find(`[data-testid="${id}"]`);
const isOn = () => at('study-set-offline').attributes('aria-checked') === 'true';
const press = async () => {
  await at('study-set-offline').trigger('click');
  await vi.waitFor(() => expect(at('study-offline-note').text()).toMatch(/^[^…]+$/));
};
const asked = () => calls.filter(({ url }) => url.endsWith('/ahead')).length;

beforeEach(() => {
  localStorage.clear();
  stubCaches();
  calls = [];
  account.userId = '7';
  account.isImpersonating = false;
  ahead = async () => plan(3);
  picture = async () => new Response('picture', { headers: { 'content-length': '2000000' } });
  vi.stubGlobal('$fetch', async (url: string, { body }: { body?: unknown } = {}) => {
    calls.push({ url, body });
    return url.endsWith('/ahead') ? ahead() : { results: [] };
  });
  vi.stubGlobal('fetch', async () => picture());
});
afterEach(() => {
  page.now?.unmount();
  vi.restoreAllMocks();
});

describe('the switch', () => {
  test('is off at first, and turned on it keeps the cards and says until when', async () => {
    await open();
    expect([isOn(), at('study-offline-note').text()]).toEqual([false, '']);

    await press();

    expect(isOn()).toBe(true);
    expect(at('study-offline-note').text()).toMatch(/^3 cards saved, enough until Thursday, March 12 \(\d+ MB\)$/);
    expect((await loadPlan())?.cards).toHaveLength(3);
    expect(offlineAccount()).toEqual({ userId: '7', preferences: { mediaNameLanguage: 'JAPANESE' } });
  });

  test('says what is here when the page opens again, without asking for more', async () => {
    await open();
    await press();
    await open();
    await vi.waitFor(() => expect(at('study-offline-note').text()).toContain('3 cards saved'));
    expect([isOn(), asked()]).toEqual([true, 1]);
  });

  test('brings the cards again when the browser has let go of them', async () => {
    await open();
    await press();
    await caches.delete('nd-study:7');
    await open();
    await vi.waitFor(() => expect(at('study-offline-note').text()).toContain('3 cards saved'));
    expect(asked()).toBe(2);
  });

  test('turned off leaves nothing here', async () => {
    await open();
    await press();
    await at('study-set-offline').trigger('click');
    await vi.waitFor(() => expect(isOn()).toBe(false));
    expect([await caches.keys(), localStorage.length]).toEqual([[], 0]);
  });

  test('says so when there is no room, and can be tried again', async () => {
    picture = async () => {
      throw new DOMException('No room', 'QuotaExceededError');
    };
    await open();
    await press();
    expect(at('study-offline-note').text()).toContain('Your cards could not be saved on this device');

    picture = async () => new Response('picture');
    await at('study-offline-note').find('button').trigger('click');
    await vi.waitFor(() => expect(at('study-offline-note').text()).toContain('3 cards saved'));
  });

  test('is not there for whoever looks into the account of somebody else', async () => {
    account.isImpersonating = true;
    await open();
    expect(at('study-set-offline').exists()).toBe(false);
  });
});

describe('bringing the cards again', () => {
  const answer = (clientId: string): StudyAnswer => ({
    clientId,
    key: '1:たべる:reading',
    rating: 3,
    reviewedAt: NOON,
    durationMs: 1000,
    segment: null,
  });
  async function kept() {
    await open();
    await press();
    calls = [];
    return useOfflineStudy();
  }

  test('happens when something changed since the last time', async () => {
    const { refresh } = await kept();
    await refresh('today');
    await refresh('today');
    expect(asked()).toBe(1);
    await refresh('tomorrow');
    expect(asked()).toBe(2);
  });

  test('comes after the answers given here, which the new cards know of', async () => {
    const { refresh } = await kept();
    await refresh('today');
    calls = [];
    const outbox = new StudyOutbox(7);
    outbox.add(answer('a'));

    await refresh('today');

    expect(calls.map(({ url }) => url.split('/').at(-1))).toEqual(['reviews', 'ahead']);
    expect(outbox.given()).toEqual([]);
  });

  test('an answer given while they come is not one they know of', async () => {
    const { refresh } = await kept();
    const outbox = new StudyOutbox(7);
    ahead = async () => {
      outbox.add(answer('late'));
      return plan(3);
    };
    await refresh();
    expect(outbox.given()).toHaveLength(1);
  });

  test('without a connection what is here stays', async () => {
    const { refresh, status } = await kept();
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    ahead = async () => {
      throw new TypeError('fetch failed');
    };
    await refresh();
    expect([status.value, (await loadPlan())?.cards.length]).toEqual(['ready', 3]);
  });

  test('signing out in the middle of it leaves nothing here', async () => {
    const { refresh, status } = await kept();
    ahead = async () => {
      localStorage.removeItem('nd-study-offline');
      return plan(3);
    };
    await refresh();
    expect([status.value, await caches.keys()]).toEqual(['off', []]);
  });

  test('the cards of whoever used this browser before are not for the next one', async () => {
    const { refresh } = await kept();
    account.userId = '8';
    await refresh();
    expect([asked(), await caches.keys(), offlineAccount()]).toEqual([0, [], null]);
  });
});
