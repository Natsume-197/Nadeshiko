// @vitest-environment happy-dom
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { reactive, ref } from 'vue';
import { studyDayIso } from '@brigadasos/nadeshiko-shared/studyDay';
import { createMemoryHistory, createRouter, RouterLink, useRoute, useRouter } from 'vue-router';
import { importedByNuxt, studyComponents, studyStubs } from '../../../test/study-components';
import { cardStats, studyDeck, studyHistory, studyStats, summary, wordsKnown } from '../../../test/study-fixtures';
import { studyI18n, studyI18nPlugin } from '../../../test/study-i18n';
import * as dayTexts from '~/composables/useDayTexts';
import * as pickedMark from '~/composables/usePickedMark';
import * as statsRequest from '~/composables/useStatsRequest';
import type { CardStats, StatsRange, StudyHistory } from '~/utils/studyStats';

vi.mock('~/utils/apiError', async (original) => ({
  ...(await original<typeof import('~/utils/apiError')>()),
  handleApiError: vi.fn(),
}));

const user = reactive({ userId: '7' as string | null });
const decks = [studyDeck({ id: 1, name: 'Anime' }), studyDeck({ id: 2, name: 'JLPT N5' })];
const study = { summary: ref<ReturnType<typeof summary> | null>(null), load: vi.fn(async () => {}) };
importedByNuxt(dayTexts, pickedMark, statsRequest);
vi.stubGlobal('definePageMeta', () => {});
vi.stubGlobal('useSeoMeta', () => {});
vi.stubGlobal('useI18n', () => studyI18n);
vi.stubGlobal('useFormat', () => ({
  formatNumber: (value: number) => value.toLocaleString('en'),
  formatPercent: (value: number) => `${Math.round(value * 1000) / 10}%`,
  formatDate: () => 'Mar 10, 2020',
}));
vi.stubGlobal('useLocalePath', () => (to: unknown) => to);
vi.stubGlobal('useRoute', useRoute);
vi.stubGlobal('useRouter', useRouter);
vi.stubGlobal('userStore', () => user);
vi.stubGlobal('useStudy', () => study);
vi.stubGlobal('resolveComponent', () => RouterLink);

import Stats from './stats.vue';

let cards: CardStats;
let history: StudyHistory;
let broken: string[];
let asked: string[];

/** What was asked for: the part, the range or the page, and the deck. */
async function serve(path: string, { query }: { query: Record<string, string | number | undefined> }) {
  const part = path.replace('/v1/user/study/stats', '').slice(1) || 'stats';
  asked.push([part, query.days, query.deck && `of ${query.deck}`].filter(Boolean).join(' '));
  if (broken.includes(part)) throw new Error('no connection');
  const range = query.days as StatsRange;
  if (part === 'stats') return studyStats(range);
  if (part === 'known') return wordsKnown(range);
  if (part === 'cards') return cards;
  if (part === 'history') return history;
  throw new Error(`nothing at ${part}`);
}

let page: VueWrapper;
const router = createRouter({
  history: createMemoryHistory(),
  routes: ['/study', '/study/stats', '/study/cards', '/study/history'].map((path) => ({
    path,
    component: { template: '<i />' },
  })),
});
const at = (testId: string) => page.find(`[data-testid="study-stats-${testId}"]`);
const query = () => router.currentRoute.value.query;

async function visit(address = '/study/stats') {
  await router.push(address);
  page = mount(Stats, {
    attachTo: document.body,
    global: {
      plugins: [router, studyI18nPlugin],
      components: { ...studyComponents, NuxtLink: RouterLink },
      stubs: { StudyNav: true, StudyFilesComing: true, StudySelect: studyStubs.StudySelect, UiBaseIcon: true },
    },
  });
  await flushPromises();
}

beforeEach(() => {
  cards = cardStats();
  history = studyHistory();
  broken = [];
  asked = [];
  user.userId = '7';
  study.summary.value = summary({ decks });
  vi.stubGlobal('$fetch', serve);
});
afterEach(() => page.unmount());

describe('the statistics', () => {
  test('have the charts in the order of Anki, and then the words known', async () => {
    await visit();
    expect(page.findAll('.stats h2').map((title) => title.text())).toEqual([
      'Today',
      'Future due',
      'Calendar',
      'Reviews',
      'Card counts',
      'Review intervals',
      'Card stability',
      'Card difficulty',
      'Card retrievability',
      'Retention',
      'Hourly breakdown',
      'Answer buttons',
      'Added',
      'Learned by reviewing',
    ]);
    expect(asked.sort()).toEqual(['cards', 'history', 'known 30', 'stats 30']);
    expect(study.load).toHaveBeenCalled();
  });

  test('have their shape until the main ones come, and the slower ones keep theirs', async () => {
    const waiting: Record<string, () => void> = {};
    vi.stubGlobal('$fetch', async (path: string, options: Parameters<typeof serve>[1]) => {
      const kind = path.endsWith('/known') ? 'slow' : 'main';
      await new Promise<void>((resolve) => {
        const before = waiting[kind];
        waiting[kind] = () => {
          before?.();
          resolve();
        };
      });
      return serve(path, options);
    });
    await visit();
    expect(at('skeleton').attributes('aria-label')).toBe('Loading');
    waiting.main?.();
    await flushPromises();
    expect(at('skeleton').exists()).toBe(false);
    expect(at('known').find('[role="status"]').exists()).toBe(true);
    waiting.slow?.();
    await flushPromises();
    expect(page.find('[role="status"]').exists()).toBe(false);
  });

  test('look further back when asked, and the address remembers it', async () => {
    await visit('/study/stats?deck=2');
    expect(
      at('range')
        .findAll('label')
        .map((label) => label.text()),
    ).toEqual(['1 month', '3 months', '1 year', 'All']);

    asked = [];
    await at('range-90').setValue();
    await flushPromises();
    expect(query()).toEqual({ days: '90', deck: '2' });
    // The cards and the days are the same in any range.
    expect(asked).toEqual(['stats 90 of 2', 'known 90 of 2']);

    await at('range-30').setValue();
    await flushPromises();
    expect(query()).toEqual({ deck: '2' });
  });

  test('open on the range of the address, or on a month when it says something else', async () => {
    await visit('/study/stats?days=all');
    expect(asked).toContain('stats all');
    page.unmount();
    asked = [];
    await visit('/study/stats?days=28');
    expect(asked).toContain('stats 30');
  });

  test('can be of one deck', async () => {
    await visit();
    const deck = at('deck');
    expect(deck.findAll('option').map((option) => option.text())).toEqual(['All decks', 'Anime', 'JLPT N5']);

    asked = [];
    await deck.setValue('JLPT N5');
    await flushPromises();
    expect(query()).toEqual({ deck: '2' });
    expect(asked.sort()).toEqual(['cards of 2', 'history of 2', 'known 30 of 2', 'stats 30 of 2']);
    expect(at('counts-young').attributes('href')).toBe('/study/cards?filter=young&deck=2');

    await deck.setValue('All decks');
    await flushPromises();
    expect(query()).toEqual({});
  });

  test('do not ask for the deck of who has one, and forget one that is not there any more', async () => {
    study.summary.value = null;
    await visit('/study/stats?deck=9');
    expect(asked).toContain('cards of 9');
    study.summary.value = summary({ decks: decks.slice(0, 1) });
    await flushPromises();
    expect(query()).toEqual({});
    expect(at('deck').exists()).toBe(false);
  });

  test('of someone who never studied lead to the start', async () => {
    const none = { learning: 0, relearning: 0, young: 0, mature: 0, known: 0, paused: 0, buried: 0 };
    cards = cardStats({ counts: { new: 3, ...none } });
    history = studyHistory({ since: null, days: [], streak: 0 });
    await visit();
    expect(at('empty').get('a').attributes('href')).toBe('/study');
    expect(at('reviews').exists()).toBe(false);
    page.unmount();

    // Without answers, but with words that they said they knew.
    cards = cardStats({ counts: { new: 3, ...none, mature: 2 } });
    await visit();
    expect(at('empty').exists()).toBe(false);
  });
});

describe('when something fails', () => {
  test('all of it can be tried again', async () => {
    broken = ['cards'];
    await visit();
    expect(page.get('[role="alert"]').text()).toContain('Try again');
    expect(page.find('.stats').exists()).toBe(false);

    broken = [];
    await page.get('[role="alert"] button').trigger('click');
    await flushPromises();
    expect(page.find('[role="alert"]').exists()).toBe(false);
    expect(at('counts').text()).toContain('100 cards');
  });

  test('the words known do not take the rest with them', async () => {
    broken = ['known'];
    await visit();
    expect(at('reviews').text()).toContain('600');
    expect(page.findAll('[role="alert"]')).toHaveLength(1);

    broken = [];
    await at('known').get('[role="alert"] button').trigger('click');
    await flushPromises();
    expect(at('known').text()).toContain('1,230 words');
  });

  test('what has come is not faded while the words known are still counted', async () => {
    vi.stubGlobal('$fetch', (path: string, options: { query: Record<string, string> }) =>
      path.endsWith('/known') ? new Promise(() => {}) : serve(path, options),
    );
    await visit();
    expect(page.get('.stats').attributes('aria-busy')).toBe('false');
    expect(at('known').find('[role="status"]').exists()).toBe(true);
  });

  test('what was there is faded until the answer comes, and one that comes late does not replace a newer one', async () => {
    const waiting: Array<() => void> = [];
    await visit();
    vi.stubGlobal('$fetch', async (path: string, options: { query: Record<string, string> }) => {
      const answer = await serve(path, options);
      if (path.endsWith('/stats')) await new Promise<void>((resolve) => waiting.push(resolve));
      return answer;
    });
    await at('range-90').setValue();
    await flushPromises();
    expect(page.get('.stats').attributes('aria-busy')).toBe('true');
    expect(at('reviews').text()).toContain('1 month ago');
    await at('range-364').setValue();
    await flushPromises();

    waiting[1]?.();
    await flushPromises();
    waiting[0]?.();
    await flushPromises();
    expect(at('reviews').text()).toContain('1 year ago');
    expect(page.get('.stats').attributes('aria-busy')).toBe('false');
  });
});

describe('a day of the calendar', () => {
  test('leads to what was answered that day, once it is read with a finger', async () => {
    await visit('/study/stats?deck=2');
    const [day] = history.days.at(-1) ?? [];
    const square = at('calendar').get(`[data-mark="${day}"]`);
    const touch = async () => {
      await square.trigger('pointerdown');
      await square.trigger('click');
      await flushPromises();
    };
    vi.spyOn(document, 'elementFromPoint').mockReturnValue(square.element);
    await touch();
    expect(router.currentRoute.value.path).toBe('/study/stats');
    await touch();
    expect(router.currentRoute.value.fullPath).toBe(`/study/history?deck=2&day=${studyDayIso(Number(day))}`);
  });
});

describe('another account in the same tab', () => {
  test('sees its own numbers, and nobody signed out sees any', async () => {
    await visit();
    history = studyHistory({ since: null, days: [] });
    cards = cardStats({
      counts: { new: 0, learning: 0, relearning: 0, young: 0, mature: 0, known: 0, paused: 0, buried: 0 },
    });
    user.userId = '8';
    await flushPromises();
    expect(at('empty').exists()).toBe(true);

    user.userId = null;
    await flushPromises();
    expect(at('empty').exists()).toBe(false);
    expect(router.currentRoute.value.path).toBe('/study');
  });
});
