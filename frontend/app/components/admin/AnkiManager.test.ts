// @vitest-environment happy-dom
import type { AnkiHold } from '@brigadasos/nadeshiko-shared/ankiAddon';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { studyI18n } from '../../../test/study-i18n';

const handleApiError = vi.fn();
vi.mock('~/utils/apiError', () => ({ handleApiError: (...given: unknown[]) => handleApiError(...given) }));
const refreshOverview = vi.fn();
vi.stubGlobal('useAdminOverview', () => ({ refresh: refreshOverview }));
vi.stubGlobal('useI18n', () => studyI18n);
vi.stubGlobal('useLocalePath', () => (path: string) => path);
vi.stubGlobal('useFormat', () => ({ formatNumber: String, formatRelativeTime: (at: number) => `at ${at}` }));

import AnkiManager from './AnkiManager.vue';

const t = (key: string, values: Record<string, unknown> = {}) => studyI18n.t(`adminAnki.${key}`, values);
const WORKING: AnkiHold = { onHold: false, since: null, by: null, answers: 12, notes: 3, readers: 4, lastAt: 1 };

/** The server's side of the switch. */
let server: AnkiHold;
let fails: (method: string) => boolean;
const asked: Array<[string, unknown]> = [];
vi.stubGlobal('$fetch', async (path: string, { method = 'GET', body }: { method?: string; body?: AnkiHold } = {}) => {
  expect(path).toBe('/v1/admin/anki');
  asked.push([method, body]);
  if (fails(method)) throw new Error('offline');
  if (body)
    server = { ...server, onHold: body.onHold, since: body.onHold ? 2 : null, by: body.onHold ? 'kevin' : null };
  return { ...server };
});

let page: VueWrapper;
const at = (name: string) => page.find(`[data-testid="admin-anki-${name}"]`);
const dialog = () => page.find('[data-testid="sure"]');
const press = async (name: string) => {
  await page.find(`[data-testid="${name}"]`).trigger('click');
  await flushPromises();
};
async function show() {
  page = mount(AnkiManager, {
    global: {
      stubs: {
        UiBaseIcon: true,
        NuxtLink: true,
        CommonConfirmModal: {
          props: ['visible', 'title', 'description', 'confirmLabel'],
          emits: ['confirm', 'cancel'],
          template: `<div v-if="visible" data-testid="sure">{{ title }} {{ description }}
            <button data-testid="yes" @click="$emit('confirm')">{{ confirmLabel }}</button>
            <button data-testid="no" @click="$emit('cancel')" /></div>`,
        },
      },
    },
  });
  await flushPromises();
}

beforeEach(() => {
  vi.clearAllMocks();
  asked.length = 0;
  server = { ...WORKING };
  fails = () => false;
});
afterEach(() => page.unmount());

test('is stopped for everyone after a second yes, and says who did it', async () => {
  await show();
  expect(at('state').text()).toBe(t('working'));
  expect(page.text()).toContain(t('last', { when: 'at 1' }));
  expect(['answers', 'notes', 'readers'].map((name) => at(name).text())).toEqual(['12', '3', '4']);

  await press('admin-anki-switch');
  expect(dialog().text()).toContain(t('stopAbout'));
  await press('no');
  expect([dialog().exists(), asked.length]).toEqual([false, 1]);

  await press('admin-anki-switch');
  await press('yes');
  expect(asked.at(-1)).toEqual(['PUT', { onHold: true }]);
  expect(at('state').text()).toBe(t('stopped'));
  expect(at('title').text()).toBe(t('off'));
  expect(page.text()).toContain(t('offBy', { name: 'kevin', when: 'at 2' }));
  // The menu says it too.
  expect(refreshOverview).toHaveBeenCalledOnce();
});

test('goes on after a second yes', async () => {
  server = { ...WORKING, onHold: true, since: 2 };
  await show();
  // The account of whoever stopped it is gone.
  expect(page.text()).toContain(t('offSince', { when: 'at 2' }));
  await press('admin-anki-switch');
  expect(dialog().text()).toContain(t('resumeAbout'));
  await press('yes');
  expect(asked.at(-1)).toEqual(['PUT', { onHold: false }]);
  expect(at('state').text()).toBe(t('working'));
});

test('shows how it is when nobody knows whether the change arrived', async () => {
  await show();
  fails = (method) => method === 'PUT';
  // It did, and only its answer was lost.
  server = { ...server, onHold: true, since: 2, by: 'kevin' };
  await press('admin-anki-switch');
  await press('yes');
  expect(handleApiError).toHaveBeenCalledExactlyOnceWith('admin:anki-switch-failed', expect.anything(), {
    toastKey: 'adminAnki.saveError',
  });
  expect(at('state').text()).toBe(t('stopped'));
  expect(at('switch').attributes('disabled')).toBeUndefined();
});

test('has no button while it does not know how it is, and can ask again', async () => {
  fails = () => true;
  await show();
  expect([at('switch').exists(), at('state').exists()]).toEqual([false, false]);
  expect(page.text()).toContain(t('loadError'));
  fails = () => false;
  await press('admin-anki-reload');
  expect(at('switch').exists()).toBe(true);
});
