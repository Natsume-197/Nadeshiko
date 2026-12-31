// @vitest-environment happy-dom
import type { ModelTitle, ModelTitles } from '@brigadasos/nadeshiko-shared/saidWords';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { reactive, shallowRef } from 'vue';
import { studyI18n } from '../../../test/study-i18n';

const handleApiError = vi.fn();
vi.mock('~/utils/apiError', () => ({ handleApiError: (...given: unknown[]) => handleApiError(...given) }));
const push = vi.fn();
let kept = shallowRef<ModelTitles | null>(null);
vi.stubGlobal('useState', () => kept);
vi.stubGlobal('useI18n', () => studyI18n);
vi.stubGlobal('useLocalePath', () => (path: string) => path);
const route = reactive<{ query: Record<string, string> }>({ query: {} });
vi.stubGlobal('useRoute', () => route);
vi.stubGlobal('useRouter', () => ({ push, replace: (to: typeof route) => Object.assign(route, to) }));
vi.stubGlobal('useFormat', () => ({ formatNumber: String, formatPercent: (ratio: number) => `${ratio * 100}%` }));
vi.mock('~/composables/useFormat', () => ({
  useFormat: () => ({ formatNumber: String, formatUsdCents: (cents: number) => `$${cents / 100}` }),
}));
const toast = vi.fn();
vi.stubGlobal('useToastSuccess', toast);

import { useModelCost } from '~/composables/useModelCost';
import { useModelTitles } from '~/composables/useModelTitles';
import ConfirmModal from '../common/ConfirmModal.vue';
import WordsManager from './WordsManager.vue';

vi.stubGlobal('useModelTitles', useModelTitles);
vi.stubGlobal('useModelCost', useModelCost);

const t = (key: string, values: Record<string, unknown> = {}, count = 1) =>
  studyI18n.t(`adminWords.${key}`, values, count);
const title = (publicId: string, more: Partial<ModelTitle> = {}): ModelTitle => ({
  ...{ publicId, title: publicId, japanese: `${publicId}語`, coverUrl: '', state: 'read', progress: 0 },
  changes: 0,
  sentences: 4_000,
  ...more,
});

let server: ModelTitles;
let isBroken: boolean;
const asked: Array<[string, string, unknown]> = [];
vi.stubGlobal('$fetch', async (path: string, { method = 'GET', body }: { method?: string; body?: object } = {}) => {
  asked.push([method, path.replace('/v1/admin/said-words', ''), body]);
  if (isBroken) throw new Error('offline');
  const { media } = (body ?? {}) as { media?: string[] };
  if (path.endsWith('/run') && media) {
    server.titles = server.titles.map((one) => (media.includes(one.publicId) ? { ...one, state: 'waiting' } : one));
    server.run = { titles: media.length, done: 0, sentences: 4_000 * media.length, left: 4_000 * media.length };
  }
  if (path.endsWith('/stop')) {
    server.titles = server.titles.map((one) => (one.state === 'waiting' ? { ...one, state: 'unread' } : one));
    server.run = null;
  }
  return structuredClone(server);
});

let page: VueWrapper;
const at = (id: string) => page.find(`[data-testid="${id}"]`);
async function show() {
  page = mount(WordsManager, {
    global: {
      components: { CommonConfirmModal: ConfirmModal },
      stubs: {
        UiBaseIcon: true,
        NuxtLink: { template: '<a><slot /></a>' },
        CommonBaseModal: { props: ['open'], template: '<div v-if="open"><slot /></div>' },
      },
    },
  });
  await flushPromises();
}
async function press(id: string) {
  await at(id).trigger('click');
  await flushPromises();
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  asked.length = 0;
  isBroken = false;
  route.query = {};
  kept = shallowRef(null);
  server = {
    ...{ problem: null, run: null, versions: [], decided: 0 },
    titles: [
      title('broken', { state: 'failed', changes: 2 }),
      title('new', { state: 'unread' }),
      title('other', { state: 'unread' }),
      title('done', { changes: 9 }),
    ],
  };
});
afterEach(() => {
  page.unmount();
  vi.useRealTimers();
});

test('shows what each title has, and opens it', async () => {
  await show();
  expect(at('models-done').find('[data-testid="models-changes"]').text()).toBe('9');
  expect(at('models-done').find('[data-testid="models-open"]').text()).toBe(t('open'));
  expect(at('models-done').find('[data-testid="model-state"]').exists()).toBe(false);
  expect(at('models-new').text()).toContain(t('unread'));
  expect(at('models-problem').exists()).toBe(false);
  expect(at('models-run').exists()).toBe(false);

  await press('models-done');
  expect(push).toHaveBeenCalledWith('/admin/words/done');

  await at('models-search').setValue('BROKEN');
  expect(page.findAll('tbody tr')).toHaveLength(1);
  await at('models-search').setValue('done語');
  expect(at('models-done').exists()).toBe(true);
  await at('models-search').setValue('nothing');
  expect(page.text()).toContain(t('empty'));
});

const tick = (id: string, on = true) => at(`models-pick-${id}`).setValue(on);
const states = () =>
  page
    .findAll('tbody tr')
    .map((row) => row.find('[data-testid="model-state"]'))
    .map((one) => (one.exists() ? one.text() : ''));

test('runs the ones that are picked, and says before how long it takes and what it costs', async () => {
  await show();
  expect(at('models-bar').exists()).toBe(false);
  await tick('new');
  await tick('done');
  expect(push).not.toHaveBeenCalled();
  expect(at('models-bar').text()).toContain(t('selected', { count: 2 }, 2));
  expect(at('models-bar-about').text()).toBe(
    `${t('minutes', { count: '2' }, 2)} · ${t('costUnder', { price: '$0.1' })}`,
  );
  await press('models-run-picked');
  expect(asked.at(-1)).toEqual(['POST', '/titles/run', { media: ['new', 'done'] }]);
  expect(states()).toEqual([t('failed'), t('waiting'), t('unread'), t('waiting')]);
  expect(at('models-bar').exists()).toBe(false);
  // What is in the queue cannot be picked again.
  expect(at('models-pick-new').exists()).toBe(false);
});

test('picks many at once: all of the list, or with Shift the ones between two', async () => {
  await show();
  await press('models-show-left');
  await at('models-pick-all').setValue(true);
  expect(at('models-bar').text()).toContain(t('selected', { count: 3 }, 3));
  await press('models-show-all');
  expect((at('models-pick-done').element as HTMLInputElement).checked).toBe(false);
  await press('models-clear');
  expect(at('models-bar').exists()).toBe(false);

  await tick('broken');
  await at('models-other').find('td').trigger('click', { shiftKey: true });
  await tick('other');
  expect(at('models-bar').text()).toContain(t('selected', { count: 3 }, 3));
});

test('runs all that is left once it is confirmed, and all of them again when nothing is left', async () => {
  await show();
  await press('models-run-all');
  expect(page.text()).toContain(t('ask', { count: 3 }, 3));
  expect(asked.at(-1)?.[0]).toBe('GET');
  await page
    .findAll('button')
    .find((one) => one.text() === t('run'))
    ?.trigger('click');
  await flushPromises();
  expect(asked.at(-1)).toEqual(['POST', '/titles/run', { media: ['broken', 'new', 'other'] }]);
  // All of it is in the queue already.
  expect(at('models-run-all').attributes('disabled')).toBeDefined();
  page.unmount();

  server = { ...server, run: null, titles: [title('done'), title('old')] };
  await show();
  await press('models-run-all');
  expect(page.text()).toContain(t('askAgain', { count: 2 }, 2));
});

test('follows the queue until it ends, and can stop it', async () => {
  server.run = { titles: 2, done: 0, sentences: 8_000, left: 8_000 };
  server.titles = [title('new', { state: 'waiting' }), title('other', { state: 'waiting' })];
  await show();
  expect(at('models-run-now').text()).toBe(t('starting'));

  server.run = { titles: 2, done: 1, sentences: 8_000, left: 2_400 };
  server.titles = [title('new', { changes: 5 }), title('other', { state: 'reading', progress: 0.4 })];
  await vi.advanceTimersByTimeAsync(3_000);
  expect(asked.at(-1)?.[1]).toBe('/titles/progress');
  expect(at('models-run-now').text()).toBe(t('readingNow', { title: 'other' }));
  expect(at('models-run-left').text()).toContain(t('readOf', { done: 1, titles: 2 }, 2));
  expect(at('models-new').find('[data-testid="models-changes"]').text()).toBe('5');
  expect(at('models-other').text()).toContain('40%');

  server.run = null;
  server.titles = [title('new', { changes: 5 }), title('other', { changes: 3 })];
  await vi.advanceTimersByTimeAsync(3_000);
  expect(at('models-run').exists()).toBe(false);
  expect(toast).toHaveBeenCalledExactlyOnceWith(t('done', { count: 2 }, 2));
  const before = asked.length;
  await vi.advanceTimersByTimeAsync(20_000);
  expect(asked).toHaveLength(before);

  await tick('new');
  await press('models-run-picked');
  await press('models-stop');
  expect(asked.at(-1)).toEqual(['POST', '/titles/stop', undefined]);
  expect(at('models-run').exists()).toBe(false);
  expect(toast).toHaveBeenCalledOnce();
});

test('is locked until Modal is connected, and says what is missing', async () => {
  server.problem = 'unconnected';
  await show();
  expect(at('models-problem').text()).toContain(t('problem.unconnected'));
  expect(at('models-run-all').attributes('disabled')).toBeDefined();
  expect(at('model-run-again').attributes('disabled')).toBeDefined();
  await tick('new');
  expect(at('models-run-picked').attributes('disabled')).toBeDefined();
});

test('says when Modal does not answer, while it is tried again and when it stopped', async () => {
  server.problem = 'offline';
  server.run = { titles: 1, done: 0, sentences: 4_000, left: 4_000 };
  await show();
  expect(at('models-problem').text()).toBe(t('problem.retrying'));
  server.run = null;
  await vi.advanceTimersByTimeAsync(3_000);
  expect(at('models-problem').text()).toBe(t('problem.offline'));
  expect(toast).not.toHaveBeenCalled();
  expect(at('models-run-all').attributes('disabled')).toBeUndefined();
});

test('has one that could not be read tried again without opening it', async () => {
  await show();
  expect(at('models-broken').text()).toContain(t('failed'));
  await press('model-run-again');
  expect(asked.at(-1)).toEqual(['POST', '/titles/run', { media: ['broken'] }]);
  expect(push).not.toHaveBeenCalled();
  expect(at('models-broken').text()).toContain(t('waiting'));
});

test('can be tried again when it does not load, and keeps what it shows when only a later answer fails', async () => {
  isBroken = true;
  await show();
  expect(page.text()).toContain(t('error'));
  isBroken = false;
  await press('models-retry');
  expect(at('models-done').exists()).toBe(true);

  isBroken = true;
  await press('model-run-again');
  expect(at('models-done').exists()).toBe(true);
  expect(at('models-broken').text()).toContain(t('failed'));
  expect(handleApiError).toHaveBeenCalledWith('admin:model-run-failed', expect.any(Error), { toastKey: undefined });
});

test('tells the versions apart, with how much each one agrees with what was decided by hand', async () => {
  const version = { isInUse: false, titles: 12, changes: 891, doubts: 507, judged: 14, right: 3 };
  server.versions = [
    { ...version, version: 'v2', titles: 1, judged: 0, right: 0 },
    { ...version, version: 'v1', isInUse: true, right: 14 },
    { ...version, version: 'v0' },
  ];
  server.decided = 14;
  await show();
  expect(at('models-version-v1').exists()).toBe(false);
  await press('models-tab-versions');
  expect(route.query).toEqual({ tab: 'versions' });
  expect(at('models-done').exists()).toBe(false);
  expect(at('models-decided').text()).toBe(t('decided', { count: '14' }));
  expect(at('models-version-v1').text()).toContain(t('inUse'));
  expect(at('models-version-v0').text()).not.toContain(t('inUse'));
  const agrees = page.findAll('[data-testid="models-agrees"]').map((one) => one.text());
  expect(agrees).toEqual(['—', t('agreesOf', { right: 14, judged: 14 }), t('agreesOf', { right: 3, judged: 14 })]);
});
