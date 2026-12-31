// @vitest-environment happy-dom
import type { AnswerPage, GivenAnswer } from '@brigadasos/nadeshiko-shared/studyApi';
import { studyDayIso } from '@brigadasos/nadeshiko-shared/studyDay';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { computed, reactive, ref } from 'vue';
import { createMemoryHistory, createRouter, RouterLink, useRoute, useRouter } from 'vue-router';
import { importedByNuxt, studyComponents, studyStubs } from '../../../test/study-components';
import { studyDeck, summary } from '../../../test/study-fixtures';
import { studyI18n, studyI18nPlugin } from '../../../test/study-i18n';
import * as cardDetails from '~/composables/useCardDetails';
import * as dayTexts from '~/composables/useDayTexts';
import * as hoverIntent from '~/composables/useHoverIntent';
import * as statsRequest from '~/composables/useStatsRequest';
import { StudyOutbox } from '~/utils/studyQueue';

vi.mock('~/utils/apiError', async (original) => ({
  ...(await original<typeof import('~/utils/apiError')>()),
  handleApiError: vi.fn(),
}));

const user = reactive({ userId: '7' as string | null });
const changes = ref(0);
const actions = { changes, progress: ref(null), forget: vi.fn(), act: vi.fn(), toDeck: vi.fn() };
const decks = [studyDeck({ id: 1, name: 'Anime' }), studyDeck({ id: 2, name: 'JLPT N5' })];
importedByNuxt(cardDetails, dayTexts, hoverIntent, statsRequest);
vi.stubGlobal('definePageMeta', () => {});
vi.stubGlobal('useSeoMeta', () => {});
vi.stubGlobal('useI18n', () => studyI18n);
vi.stubGlobal('useFormat', () => ({ formatNumber: (value: number) => value.toLocaleString('en') }));
vi.stubGlobal('useLocalePath', () => (to: unknown) => to);
vi.stubGlobal('useRoute', useRoute);
vi.stubGlobal('useRouter', useRouter);
vi.stubGlobal('userStore', () => user);
vi.stubGlobal('useStudy', () => ({ load: vi.fn(), summary: computed(() => summary({ decks })) }));
vi.stubGlobal('useCardActions', () => actions);
vi.stubGlobal('useRuntimeConfig', () => ({ public: {} }));

import History from './history.vue';

const TODAY = 20_817;
const answer = (i: number, more: Partial<GivenAnswer> = {}): GivenAnswer => ({
  ...{ id: `answer-${i}`, at: Date.UTC(2026, 11, 30, 12), day: TODAY, key: `${i}:かな:reading`, headword: `語${i}` },
  ...{ reading: null, furigana: null, meaning: 'word', rating: 3, origin: 'web' },
  ...{ standing: 'young' },
  ...more,
});
let answers: GivenAnswer[];
let asked: Array<Record<string, unknown>>;
let broken: boolean;

async function serve(_: string, { query }: { query: Record<string, unknown> }): Promise<AnswerPage> {
  asked.push(
    Object.fromEntries(Object.entries(query).filter(([name, value]) => value !== undefined && name !== 'timeZone')),
  );
  if (broken) throw new Error('no connection');
  const from = answers.findIndex(({ id }) => id === query.before) + 1;
  const to = from + Number(query.limit);
  const page = answers.slice(from, to);
  const days = [...new Set(page.map(({ day }) => day))].map((day) => ({ day, answers: 1_200, failed: 1, minutes: 4 }));
  return { answers: page, more: to < answers.length, today: TODAY, days: query.failed || query.q ? [] : days };
}

let page: VueWrapper;
const router = createRouter({
  history: createMemoryHistory(),
  routes: ['/study', '/study/cards', '/study/history'].map((path) => ({ path, component: { template: '<i />' } })),
});
const at = (testId: string) => page.find(`[data-testid="study-history-${testId}"]`);
const daysShown = () => page.findAll('[data-testid="study-history-of"]');
const rows = () => page.findAll('.given');
const address = () => router.currentRoute.value.fullPath;

async function visit(to = '/study/history') {
  await router.push(to);
  page = mount(History, {
    attachTo: document.body,
    global: {
      plugins: [router, studyI18nPlugin],
      components: { ...studyComponents, NuxtLink: RouterLink },
      stubs: {
        StudyNav: true,
        StudyFilesComing: true,
        StudyCardsDetail: true,
        StudySelect: studyStubs.StudySelect,
        UiBaseIcon: true,
      },
    },
  });
  await flushPromises();
}

beforeEach(() => {
  answers = [answer(1), answer(2, { day: TODAY - 1 })];
  asked = [];
  broken = false;
  user.userId = '7';
  actions.act.mockReset();
  vi.stubGlobal('$fetch', serve);
});
afterEach(() => page.unmount());

describe('the history', () => {
  test('goes day by day, with what was done on each', async () => {
    await visit();
    expect(daysShown().map((day) => day.get('header').text().replace(/\s+/g, ' '))).toEqual([
      'Today1,200 answers · 4 min · 1 missed',
      'Yesterday1,200 answers · 4 min · 1 missed',
    ]);
  });

  test('has the answers of a review that was just left', async () => {
    const calls: string[] = [];
    vi.stubGlobal('$fetch', async (path: string, options: Parameters<typeof serve>[1]) => {
      calls.push(path);
      return path.endsWith('/reviews') ? { results: [] } : serve(path, options);
    });
    const given = { clientId: 'a', key: '1:かな:reading', rating: 3 as const, reviewedAt: 1 };
    new StudyOutbox(7).add({ ...given, durationMs: 1_000, segment: null });
    await visit();
    expect(calls).toEqual(['/v1/user/study/reviews', expect.stringContaining('/answers')]);
  });

  test('shows how the card is going, the word, and what was answered', async () => {
    answers = [answer(1, { rating: 1, reading: 'ごいち', standing: 'learning' }), answer(2, { origin: 'anki' })];
    await visit();
    const [first, second] = rows();
    expect(first?.find('.card-dot.is-learning').exists()).toBe(true);
    expect(first?.get('.given__word').text()).toBe('語1ごいち');
    expect(first?.get('.given__meaning').text()).toBe('word');
    expect(first?.get('.given__answer').text()).toBe("Didn't know");
    expect(first?.get('.given__answer').classes()).toContain('is-failed');
    expect(first?.find('[aria-label="in Anki"]').exists()).toBe(false);
    expect(second?.find('[aria-label="in Anki"]').exists()).toBe(true);
  });

  test('opens a card over the list, which stays as it is', async () => {
    await visit('/study/history?failed=1');
    await rows()[0]?.get('a').trigger('click');
    await flushPromises();
    expect(decodeURIComponent(address())).toBe('/study/history?failed=1&card=1:かな:reading');
    expect(asked).toHaveLength(1);
  });

  test('has more below, with the keyboard on the first of them', async () => {
    answers = Array.from({ length: 50 }, (_, i) => answer(i, { day: TODAY - Math.floor(i / 30) }));
    await visit();
    expect(rows()).toHaveLength(40);
    await at('more').trigger('click');
    await flushPromises();
    expect(rows()).toHaveLength(50);
    expect(daysShown()).toHaveLength(2);
    expect(document.activeElement?.textContent).toContain('語40');
    expect(at('more').exists()).toBe(false);
  });

  test('reads again what it has when something is done to a card', async () => {
    await visit();
    changes.value++;
    await flushPromises();
    expect(asked.at(-1)).toEqual({ limit: 40, locale: 'en' });
    expect(asked).toHaveLength(2);
  });
});

describe('what is looked for', () => {
  test('goes in the address and to the server', async () => {
    await visit('/study/history?q=taberu&deck=2&day=2026-12-28');
    expect(asked[0]).toEqual({ q: 'taberu', kana: 'たべる', deck: 2, until: TODAY - 2, limit: 40, locale: 'en' });
    expect(studyDayIso(TODAY - 2)).toBe('2026-12-28');

    await page.get('[data-testid="study-history-which-failed"]').setValue();
    await flushPromises();
    expect(asked.at(-1)).toMatchObject({ failed: 1, deck: 2 });
    await at('today').trigger('click');
    await flushPromises();
    expect(address()).toBe('/study/history?q=taberu&failed=1&deck=2');
  });

  test('can be a day', async () => {
    await visit();
    await at('day').setValue('2026-12-28');
    await flushPromises();
    expect(asked.at(-1)).toMatchObject({ until: TODAY - 2 });
    expect(address()).toBe('/study/history?day=2026-12-28');
  });

  test('can be nothing that there is, which is not to have no answers', async () => {
    answers = [];
    await visit('/study/history?failed=1');
    expect(at('none').text()).toContain('No answers match');
    await at('none').get('button').trigger('click');
    await flushPromises();
    expect(at('none').text()).toContain('No answers yet');
  });
});

test('says when it could not be read, and tries again', async () => {
  broken = true;
  await visit();
  expect(rows()).toHaveLength(0);
  broken = false;
  await page.get('[role="alert"] button').trigger('click');
  await flushPromises();
  expect(rows()).toHaveLength(2);
});

test('leads to the cards and back', async () => {
  await visit();
  expect(
    page
      .findAll('[data-testid="study-views"] a')
      .map((view) => [view.attributes('href'), view.attributes('aria-current')]),
  ).toEqual([
    ['/study/cards', undefined],
    ['/study/history', 'page'],
  ]);
});
