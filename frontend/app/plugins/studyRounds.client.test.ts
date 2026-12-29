// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { forgetRounds, setNotices, tellRounds, wantsNotices } from '~/utils/roundNotices';

const NOW = 1_800_000_000_000;
const MINUTE = 60_000;
const toast = vi.fn();
vi.mock('~/utils/toast', () => ({ useToastInfo: (text: string) => toast(text) }));
vi.mock('~/utils/reportError', () => ({ reportError: vi.fn() }));

const account = { isLoggedIn: true, userId: '7' };
const router = { currentRoute: { value: { path: '/en/study' } }, push: vi.fn() };
vi.stubGlobal('defineNuxtPlugin', (plugin: unknown) => plugin);
vi.stubGlobal('useRouter', () => router);
vi.stubGlobal('userStore', () => account);
vi.stubGlobal('useLocalePath', () => (path: string) => `/en${path}`);

const notices: Array<{ title: string; onclick?: () => void }> = [];
class Notice {
  static permission = 'default';
  static requestPermission = async () => Notice.permission;
  onclick?: () => void;
  close = vi.fn();
  constructor(readonly title: string) {
    notices.push(this);
  }
}
vi.stubGlobal('Notification', Notice);

let left: number;
vi.stubGlobal('$fetch', async () => ({
  rounds: { from: NOW - 60 * MINUTE, until: NOW + 60 * MINUTE, every: 60, cards: null, late: 'spread', extra: null },
  times: [],
  left,
  pace: 10,
  last: null,
  now: Date.now(),
}));
let look = 'visible';
vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => look as DocumentVisibilityState);

async function start() {
  const { default: plugin } = (await import('./studyRounds.client')) as unknown as {
    default: { setup: (app: unknown) => void };
  };
  plugin.setup({
    $i18n: { t: (key: string, values: object) => `${key} ${Object.values(values)}` },
    hook: (_: string, run: () => void) => run(),
    runWithContext: (run: () => unknown) => run(),
  });
}

beforeEach(async () => {
  vi.useFakeTimers({ now: NOW });
  localStorage.clear();
  toast.mockReset();
  notices.length = 0;
  router.push.mockReset();
  router.currentRoute.value.path = '/en/study';
  Notice.permission = 'default';
  look = 'visible';
  left = 40;
  await start();
});
afterEach(() => vi.useRealTimers());
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

test('whoever looks at the page is told there, once, and not in the middle of a review', async () => {
  tellRounds(7, [NOW + MINUTE, NOW + 3 * MINUTE]);
  await pass(MINUTE - 20_000);
  expect(toast).not.toHaveBeenCalled();
  await pass(MINUTE);
  expect(toast).toHaveBeenCalledExactlyOnceWith('study.rounds.opened 2,2. study.rounds.waiting 40');
  router.currentRoute.value.path = '/en/study/review';
  await pass(3 * MINUTE);
  expect(toast).toHaveBeenCalledOnce();
});

test('away from the page, the browser tells whoever asked for it, and takes them to the cards', async () => {
  look = 'hidden';
  tellRounds(7, [NOW + 1_000]);
  await pass(MINUTE);
  expect(notices).toEqual([]);

  expect(await setNotices(true)).toBe(false);
  Notice.permission = 'granted';
  expect(await setNotices(true)).toBe(true);
  tellRounds(7, [Date.now() + 1_000]);
  await pass(MINUTE);
  expect(notices.map(({ title }) => title)).toEqual(['study.rounds.opened 2,2']);
  notices[0]?.onclick?.();
  expect(router.push).toHaveBeenCalledExactlyOnceWith('/en/study/review');
  await setNotices(false);
  expect(wantsNotices()).toBe(false);
});

test('there is nothing to say of a round with no cards, one that opened long ago or the ones of somebody else', async () => {
  left = 0;
  tellRounds(7, [NOW + 1_000]);
  await pass(MINUTE);
  left = 40;
  tellRounds(7, [Date.now() - 10 * MINUTE]);
  await pass(MINUTE);
  tellRounds(8, [Date.now() + 1_000]);
  await pass(MINUTE);
  forgetRounds();
  await pass(MINUTE);
  expect(toast).not.toHaveBeenCalled();
});
