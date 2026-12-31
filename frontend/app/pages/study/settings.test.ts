// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { usualWeights } from '@brigadasos/nadeshiko-shared/fsrs';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { reactive, ref } from 'vue';
import { importedByNuxt, studyComponents, studyStubs } from '../../../test/study-components';
import { NOON, settings, studyDeck, summary } from '../../../test/study-fixtures';
import { studyI18n, studyI18nPlugin } from '../../../test/study-i18n';
import * as cardProfiles from '~/composables/useCardProfiles';
import * as catchUpPaces from '~/composables/useCatchUpPaces';
import * as leaving from '~/composables/useLeaveOnSignOut';
import * as newDeck from '~/composables/useNewDeck';
import * as ownWays from '~/composables/useOwnWays';
import * as paceItems from '~/composables/usePaceItems';
import * as sourceChoices from '~/composables/useSourceChoices';
import * as study from '~/composables/useStudy';
import * as studyChoices from '~/composables/useStudyChoices';
import * as studyDecks from '~/composables/useStudyDecks';
import * as studyDevice from '~/composables/useStudyDevice';
import * as studyMemory from '~/composables/useStudyMemory';
import type { StudyMemory, StudySettings } from '~/utils/study';
import Settings from './settings.vue';

/** The settings with their real state, windows and texts; only the server is a double. */

vi.mock('~/utils/apiError', async (original) => ({
  ...(await original<typeof import('~/utils/apiError')>()),
  handleApiError: vi.fn(),
}));
vi.mock('~/utils/posthogClient', () => ({ posthog: { capture: vi.fn() } }));
importedByNuxt(cardProfiles, catchUpPaces, leaving, newDeck, ownWays, paceItems, sourceChoices);
importedByNuxt(study, studyChoices, studyDecks, studyDevice, studyMemory);
const account = reactive({ userId: '7' as string | null, isLoggedIn: true });
vi.stubGlobal('userStore', () => account);
vi.stubGlobal('definePageMeta', () => {});
vi.stubGlobal('useSeoMeta', () => {});
vi.stubGlobal('useI18n', () => studyI18n);
vi.stubGlobal('useFormat', () => ({
  formatNumber: String,
  formatPercent: (part: number) => `${part * 100}%`,
  formatDate: (at: number) => new Date(at).toISOString().slice(0, 10),
}));
vi.stubGlobal('useLocalePath', () => (path: string) => path);
vi.stubGlobal('usePhone', () => ref(false));
vi.stubGlobal('useActionToast', () => vi.fn());
vi.stubGlobal('useCardTemplates', () => ({ offered: [], templateOf: () => null }));
vi.stubGlobal('useKnownAnkiDeck', () => ({ isOffered: ref(false), decks: ref([]), kept: ref([]) }));
vi.stubGlobal('useAnkiAddon', () => ({ ensure: vi.fn(), place: '', isLinked: ref(false), known: ref(null) }));
vi.stubGlobal('useStudyFiles', () => ({ here: ref(null), load: vi.fn() }));
vi.stubGlobal('useStudyExport', () => ({ working: ref(null), words: ref(0), total: ref(0) }));
const route = reactive({ path: '/study/settings', query: { tab: '1' }, hash: '' });
const router = { replace: vi.fn(), push: vi.fn() };
vi.stubGlobal('useRoute', () => route);
vi.stubGlobal('useRouter', () => router);

let saved: StudySettings;
let sent: unknown[];
let isDown: boolean;
let memory: StudyMemory;
vi.stubGlobal('$fetch', async (url: string, { method = 'GET', body = {} as Partial<StudySettings> } = {}) => {
  if (url.endsWith('/memory')) {
    memory = { ...memory, asked: method === 'POST' };
    return memory;
  }
  if (method === 'GET') return { settings: saved, summary: summary({ decks: [IMMERSION, JLPT] }) };
  sent.push(body);
  if (isDown) throw new Error('no connection');
  saved = { ...saved, ...body, options: { ...saved.options, ...body.options } };
  return { settings: saved };
});
const IMMERSION = studyDeck({ id: 3, name: 'Immersion', settings: { newPerDay: 25, retention: 0.9 } });
const JLPT = studyDeck({ id: 4 });

async function open(loaded = true) {
  const page = mount(Settings, {
    attachTo: document.body,
    global: {
      plugins: [studyI18nPlugin],
      components: studyComponents,
      stubs: {
        ...studyStubs,
        StudyNav: true,
        StudyFilesComing: true,
        StudySettingsReminder: true,
        StudySettingsOffline: true,
      },
    },
  });
  if (loaded) await flushPromises();
  return page;
}
type Page = Awaited<ReturnType<typeof open>>;
const at = (page: Page, id: string) => page.find(`[data-testid="${id}"]`);
const press = async (page: Page, id: string) => {
  await at(page, id).trigger('click');
  await flushPromises();
};
const newWords = (page: Page) => at(page, 'study-set-new').get('input').element.value;

enableAutoUnmount(afterEach);
beforeEach(() => {
  Object.assign(account, { userId: '7', isLoggedIn: true });
  Object.assign(route, { hash: '' });
  saved = settings();
  sent = [];
  isDown = false;
  memory = { answers: 0, asked: false };
  vi.clearAllMocks();
});

test('have their shape until the reader’s come', async () => {
  const page = await open(false);
  expect(at(page, 'study-settings-skeleton').attributes('aria-label')).toBe('Loading');
  await flushPromises();
  expect(at(page, 'study-settings-skeleton').exists()).toBe(false);
  expect(newWords(page)).toBe('10');
});

test('a change shows at once, and goes back when it could not be saved', async () => {
  const page = await open();
  await at(page, 'study-set-new').get('input').setValue('20');
  await flushPromises();
  expect([sent, newWords(page)]).toEqual([[{ newPerDay: 20, reader: 7 }], '20']);
  isDown = true;
  await at(page, 'study-set-new').get('input').setValue('40');
  expect(newWords(page)).toBe('40');
  await flushPromises();
  expect(newWords(page)).toBe('20');
});

test('dates that fit their memory are worked out when they ask for it', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  memory.answers = 1240;
  const page = await open();
  const line = () => at(page, 'study-memory-state').text();
  expect(line()).toContain('1240 answers so far');
  await press(page, 'study-memory-now');
  expect(line()).toBe('Working it out…');

  const found = { weightsAt: NOON, weightsLookedAt: NOON, weightsReviews: 1240 };
  saved = { ...saved, ...found, weights: [...usualWeights(7)], weightsFrom: 'fit' };
  vi.advanceTimersByTime(2_000);
  await flushPromises();
  expect(line()).toBe('Worked out on 2026-03-10 from 1240 answers');
  vi.useRealTimers();
});

test('the address opens one of the windows, once', async () => {
  route.hash = '#breaks';
  const page = await open();
  expect(at(page, 'study-settings-window').attributes('data-step')).toBe('breaks');
  expect(router.replace).toHaveBeenCalledExactlyOnceWith({ path: '/study/settings', query: { tab: '1' } });

  // Also with the page in sight.
  route.hash = '';
  await flushPromises();
  await press(page, 'study-window-close');
  route.hash = '#slipping';
  await flushPromises();
  expect(at(page, 'study-settings-window').attributes('data-step')).toBe('slipping');
});

test('an address with something else opens nothing', async () => {
  route.hash = '#dates';
  const page = await open();
  expect(at(page, 'study-settings-window').exists()).toBe(false);
  expect(router.replace).not.toHaveBeenCalled();
});

test('a line leads to its window, and a deck with its own way to its settings', async () => {
  const page = await open();
  const title = () => page.get('[role="dialog"] h2').text();
  await press(page, 'study-open-slipping');
  expect(title()).toBe('Leeches');
  await press(page, 'study-window-close');
  // What it has the same as everybody is not its own way.
  expect(page.findAll('[data-testid="study-own-way"]').map((one) => one.text())).toEqual(['Immersion uses its own']);
  await press(page, 'study-own-way');
  expect(title()).toBe('Immersion');
  expect(at(page, 'study-deck-new').get('input').element.value).toBe('25');
});

test('without an answer it can be asked for again', async () => {
  const answer = $fetch;
  vi.stubGlobal('$fetch', () => Promise.reject(new Error('no connection')));
  const page = await open();
  expect(at(page, 'study-set-new').exists()).toBe(false);
  vi.stubGlobal('$fetch', answer);
  route.hash = '#breaks';
  await page.get('.study-settings__wait button').trigger('click');
  await flushPromises();
  expect(newWords(page)).toBe('10');
  // What the address asked for is still to be opened.
  expect(at(page, 'study-settings-window').attributes('data-step')).toBe('breaks');
});

test('they are gone as soon as the reader signs out, and the page with them', async () => {
  const page = await open();
  Object.assign(account, { userId: null, isLoggedIn: false });
  await flushPromises();
  expect(at(page, 'study-set-new').exists()).toBe(false);
  expect(router.replace).toHaveBeenCalledWith('/study');
});
