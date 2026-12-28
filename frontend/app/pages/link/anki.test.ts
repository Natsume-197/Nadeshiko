// @vitest-environment happy-dom
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { reactive } from 'vue';
import { studyI18n } from '../../../test/study-i18n';

vi.mock('~/utils/posthogClient', () => ({ posthog: { capture: vi.fn() } }));
vi.mock('~/utils/apiError', async (original) => ({
  ...(await original<typeof import('~/utils/apiError')>()),
  handleApiError: vi.fn(),
}));

type Guard = (to: { query: Record<string, string> }) => unknown;
const meta: { now: { robots?: boolean; middleware: [Guard, string] } | null } = { now: null };
const navigateTo = vi.fn(() => 'elsewhere');
const openLoginModal = vi.fn();
const account = reactive({ userId: '7' as string | null, isLoggedIn: true, userName: 'Mai', getBasicInfo: vi.fn() });
const route = reactive({ query: { code: 'bcdf-2345' } as Record<string, string> });
vi.stubGlobal('definePageMeta', (given: NonNullable<typeof meta.now>) => {
  meta.now = given;
});
vi.stubGlobal('navigateTo', navigateTo);
vi.stubGlobal('useSeoMeta', vi.fn());
vi.stubGlobal('useI18n', () => studyI18n);
vi.stubGlobal('useFormat', () => ({ formatRelativeTime: () => 'a moment ago' }));
vi.stubGlobal('useRoute', () => route);
vi.stubGlobal('useLocalePath', () => (path: string) => `/es${path}`);
vi.stubGlobal('userStore', () => account);
vi.stubGlobal('useLoginModal', () => ({ openLoginModal }));
const config = { cardOrigin: '' };
vi.stubGlobal('useRuntimeConfig', () => ({ public: config }));

import { handleApiError } from '~/utils/apiError';
import LinkPage from './anki.vue';

const about = { about: { anki: '26.11', addon: '1.0.0', system: 'Windows' }, createdAt: 1 };
let calls: Array<{ method: string; query?: unknown; body?: unknown }>;
let fails: number | null;
let page: VueWrapper;
const at = (name: string) => page.find(`[data-testid="anki-link${name && `-${name}`}"]`);
const heading = () => page.find('h1').text();
const text = (key: string) => studyI18n.t(`ankiAddon.link.${key}`);

async function visit() {
  page = mount(LinkPage, {
    attachTo: document.body,
    global: {
      stubs: {
        UiBaseIcon: true,
        StudyAnkiStart: { template: '<p data-testid="next">deck</p>' },
        NuxtLink: { props: ['to'], template: '<a :href="to"><slot /></a>' },
      },
    },
  });
  await flushPromises();
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  calls = [];
  fails = null;
  Object.assign(account, { userId: '7', isLoggedIn: true, userName: 'Mai' });
  config.cardOrigin = 'https://cards.test';
  window.history.replaceState(null, '', '/es/link/anki?code=bcdf-2345');
  route.query = { code: 'bcdf-2345' };
  vi.stubGlobal(
    '$fetch',
    async (_: string, { method = 'GET', query, body }: { method?: string; query?: unknown; body?: unknown } = {}) => {
      calls.push({ method, ...(query ? { query } : {}), ...(body ? { body } : {}) });
      if (fails) throw Object.assign(new Error('refused'), { status: fails });
      return method === 'GET' ? about : undefined;
    },
  );
});
afterEach(() => page?.unmount());

test('shows the code to compare it, and connects nothing until the button is pressed', async () => {
  await visit();
  expect(calls).toEqual([{ method: 'GET', query: { code: 'BCDF2345' } }]);
  expect(at('code').text()).toBe('BCDF-2345');
  expect(page.text()).toContain('Anki on Windows');
  expect(page.text()).toContain('Mai');

  await at('connect').trigger('click');
  await flushPromises();
  expect(calls[1]).toEqual({ method: 'POST', body: { code: 'BCDF2345', approve: true, reader: 7 } });
  expect(heading()).toBe(text('done'));
  expect(document.activeElement).toBe(page.find('h1').element);
  // The rest is on this same page. Loaded again, it would only say that the code is spent.
  expect(page.find('[data-testid="next"]').exists()).toBe(true);
  expect(window.location.pathname + window.location.search).toBe('/es/study');
});

test('where no deck can be reviewed, it leads to the rest of what Anki does', async () => {
  config.cardOrigin = '';
  await visit();
  await at('connect').trigger('click');
  await flushPromises();
  expect(at('state').text()).toBe(text('doneAbout'));
  expect(page.findAll('a').map((link) => link.attributes('href'))).toEqual([
    '/es/tools/anki',
    '/es/tools/vocabulary?tab=sources',
  ]);
});

test('from the welcome, it goes back there to choose the decks with their words', async () => {
  localStorage.setItem('nd-anki-welcome', String(Date.now()));
  await visit();
  await at('connect').trigger('click');
  await flushPromises();
  expect(at('welcome').attributes('href')).toBe('/es/welcome#anki');
  expect(page.find('[data-testid="next"]').exists()).toBe(false);
});

test('one they did not ask for can be refused', async () => {
  await visit();
  await at('refuse').trigger('click');
  await flushPromises();
  expect(calls[1]).toEqual({ method: 'POST', body: { code: 'BCDF2345', approve: false, reader: 7 } });
  expect(window.location.search).toBe('?code=bcdf-2345');
  expect([heading(), at('state').text()]).toEqual([text('refused'), text('refusedAbout')]);
  expect(at('connect').exists()).toBe(false);
});

test.each([
  [404, 'gone', 'goneAbout'],
  [429, 'refused', 'tooMany'],
  [403, 'refused', 'impersonating'],
])('an answer %i is explained', async (status, title, why) => {
  fails = status;
  await visit();
  expect([heading(), at('state').text()]).toEqual([text(title), text(why)]);
  expect(at('connect').exists()).toBe(false);
  expect(handleApiError).not.toHaveBeenCalled();
});

test('a failure can be tried again', async () => {
  fails = 500;
  await visit();
  expect(at('state').text()).toBe(studyI18n.t('errors.generic'));
  expect(handleApiError).toHaveBeenCalledOnce();
  fails = null;
  await page.find('button').trigger('click');
  await flushPromises();
  expect(at('code').exists()).toBe(true);
});

test('the time of the code runs out while they look at it', async () => {
  await visit();
  fails = 404;
  await at('connect').trigger('click');
  await flushPromises();
  expect(heading()).toBe(text('gone'));
});

test('whoever has signed in meanwhile in another tab is asked too, with their own name', async () => {
  await visit();
  account.getBasicInfo.mockImplementationOnce(async () => {
    fails = null;
    Object.assign(account, { userId: '8', userName: 'Ken' });
  });
  fails = 403;
  await at('connect').trigger('click');
  await flushPromises();
  expect(at('code').text()).toBe('BCDF-2345');
  expect(page.text()).toContain('Ken');
});

test('something that is not a code is never sent', async () => {
  route.query = { code: '<script>' };
  await visit();
  expect(calls).toEqual([]);
  expect(heading()).toBe(text('gone'));
});

test('a visitor signs in first, and goes on here', async () => {
  Object.assign(account, { userId: null, isLoggedIn: false });
  await visit();
  expect(calls).toEqual([]);
  expect(at('state').text()).toBe(text('signIn'));
  await at('sign-in').trigger('click');
  expect(openLoginModal).toHaveBeenCalledExactlyOnceWith('anki_addon');

  Object.assign(account, { userId: '7', isLoggedIn: true });
  await flushPromises();
  expect(at('code').text()).toBe('BCDF-2345');
});

test('is not for search engines, and without a code leads to how to do it', async () => {
  await visit();
  expect(meta.now?.robots).toBe(false);
  const [guard] = meta.now?.middleware ?? [];
  expect(guard?.({ query: { code: 'x' } })).toBeUndefined();
  expect(guard?.({ query: {} })).toBe('elsewhere');
  expect(navigateTo).toHaveBeenCalledExactlyOnceWith('/es/study#anki', { replace: true });
  config.cardOrigin = '';
  guard?.({ query: {} });
  expect(navigateTo).toHaveBeenLastCalledWith('/es/tools/anki', { replace: true });
});
