// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { ref } from 'vue';
import { importedByNuxt, studyComponents, studyStubs } from '../../../../test/study-components';
import { studyI18n, studyI18nPlugin } from '../../../../test/study-i18n';
import * as newDeck from '~/composables/useNewDeck';
import * as pickedMark from '~/composables/usePickedMark';
import * as statsRequest from '~/composables/useStatsRequest';
import type { StudyCalendar } from '~/utils/studyStats';
import Charts from './Charts.vue';
import FirstVisit from './FirstVisit.vue';

vi.mock('~/utils/apiError', () => ({ handleApiError: vi.fn() }));
importedByNuxt(newDeck, pickedMark, statsRequest);
vi.stubGlobal('useI18n', () => studyI18n);
vi.stubGlobal('useFormat', () => ({ formatNumber: String }));
vi.stubGlobal('userStore', () => ({ userId: '7' }));
const isPhone = ref(false);
vi.stubGlobal('useRouter', () => ({ push: vi.fn() }));
vi.stubGlobal('useLocalePath', () => (to: unknown) => to);
vi.stubGlobal('usePhone', () => isPhone);
/** 10 March 2026, a Tuesday. */
const TODAY = 20_522;
let calendar: StudyCalendar;
let asked: number;
vi.stubGlobal('$fetch', async () => {
  asked++;
  return { ...calendar };
});

const global = { plugins: [studyI18nPlugin], components: studyComponents, stubs: studyStubs };
enableAutoUnmount(afterEach);
beforeEach(() => {
  asked = 0;
  isPhone.value = false;
  calendar = {
    day: TODAY,
    since: TODAY - 400,
    streak: 12,
    coming: Array.from({ length: 30 }, (_, after) => ({ day: TODAY + after, due: after === 0 ? 50 : 40 - after })),
    days: [
      [TODAY - 400, 900],
      [TODAY - 7, 40],
      [TODAY - 1, 100],
      [TODAY, 24],
    ],
  };
});

describe('the charts of the start page', () => {
  async function charts(props: Partial<{ days: boolean; due: boolean; revision: string }> = {}) {
    const page = mount(Charts, {
      props: {
        revision: '1',
        today: 79,
        days: true,
        due: true,
        coming: false,
        modelValue: null,
        'onUpdate:modelValue': (modelValue: StudyCalendar | null) => page.setProps({ modelValue }),
        ...props,
      },
      global,
    });
    await flushPromises();
    const chart = (id: string) => page.get(`[data-testid="study-${id}"]`);
    return {
      page,
      chart,
      says: (id: string) => chart(id).get('[role="slider"]').attributes('aria-valuetext'),
      key: (id: string, key: string) => chart(id).get('[role="slider"]').trigger('keydown', { key }),
      cell: (day: number) => chart('days').get(`[data-mark="${day}"]`),
    };
  }

  test('the days have a column a week, darker the fuller they were', async () => {
    const { page, chart, cell } = await charts();
    expect(chart('days').get('h2').text()).toBe('12 days in a row');
    expect(page.findAll('.heat__cells i')).toHaveLength(26 * 7);
    expect([TODAY, TODAY - 1, TODAY - 7, TODAY - 2].map((day) => cell(day).attributes('data-level'))).toEqual([
      '1',
      '4',
      '2',
      '0',
    ]);
    // The rest of this week is to come. A day before the first week is not there.
    expect(page.findAll('.heat__cells .is-ahead')).toHaveLength(5);
    expect(page.find(`[data-mark="${TODAY - 400}"]`).exists()).toBe(false);
  });

  test('a day says what it had, with the pointer or with the arrows', async () => {
    const { page, chart, says, key, cell } = await charts();
    expect(says('days')).toBe('Today · 24 cards');
    await cell(TODAY - 1).trigger('pointermove');
    expect(chart('days').text()).toContain('Monday, March 9 · 100 cards');
    await chart('days').get('[role="slider"]').trigger('pointerleave', { pointerType: 'mouse' });
    expect(chart('days').text()).not.toContain('100 cards');
    await key('days', 'ArrowLeft');
    expect(says('days')).toBe('Tuesday, March 3 · 40 cards');
    // There is nothing after today.
    await key('days', 'End');
    await key('days', 'ArrowDown');
    expect(says('days')).toBe('Today · 24 cards');
    expect(page.findAll('.heat__cells .is-picked')).toHaveLength(1);
  });

  test('the next days say how many cards come back, and today all that there is to do', async () => {
    const { chart, says, key } = await charts();
    expect(chart('due').findAll('[data-mark]')).toHaveLength(30);
    expect(says('due')).toBe('Today · 79 cards');
    await key('due', 'ArrowRight');
    expect(says('due')).toBe('Tomorrow · 39 cards');
    await key('due', 'ArrowRight');
    expect(says('due')).toBe('In 2 days · 38 cards');
    await key('due', 'End');
    expect(says('due')).toBe('In 29 days · 11 cards');
    expect(
      chart('due')
        .findAll('.bars__scale span')
        .map((line) => line.text()),
    ).toEqual(['80', '40']);
  });

  test('one alone has the whole row, where a year fits', async () => {
    const days = await charts({ due: false });
    expect(days.page.find('[data-testid="study-due"]').exists()).toBe(false);
    expect(days.page.findAll('.heat__cells i')).toHaveLength(53 * 7);
    expect((await charts({ days: false })).page.find('[data-testid="study-days"]').exists()).toBe(false);
    expect((await charts({ days: false, due: false })).page.find('.charts').exists()).toBe(false);
    isPhone.value = true;
    expect((await charts({ due: false })).page.findAll('.heat__cells i')).toHaveLength(20 * 7);
  });

  test('are read again once something is studied', async () => {
    const { page } = await charts();
    expect(asked).toBe(1);
    await page.setProps({ revision: '2' });
    await flushPromises();
    expect(asked).toBe(2);
  });

  test('are read again when those are not the ones of now, with their room kept meanwhile', async () => {
    const { page } = await charts();
    await page.setProps({ modelValue: null });
    expect(page.findAll('[data-testid="study-chart-skeleton"]')).toHaveLength(2);
    await flushPromises();
    expect([asked, page.find('[data-testid="study-days"]').exists()]).toEqual([2, true]);
  });

  test('keep their room until they are read, only those that the reader wants, and leave it if they cannot be', async () => {
    const answers: Array<{ give: (value: unknown) => void; fail: (reason: Error) => void }> = [];
    vi.stubGlobal('$fetch', () => new Promise((give, fail) => answers.push({ give, fail })));
    const { page } = await charts({ days: false });
    const rooms = () => page.findAll('[data-testid="study-chart-skeleton"]').length;
    expect(rooms()).toBe(1);
    answers[0]?.give(calendar);
    await flushPromises();
    expect(rooms()).toBe(0);
    expect(page.find('[data-testid="study-due"]').exists()).toBe(true);

    const { page: lost } = await charts();
    expect(lost.findAll('[data-testid="study-chart-skeleton"]')).toHaveLength(2);
    answers[1]?.fail(new Error('down'));
    await flushPromises();
    expect(lost.find('.charts').exists()).toBe(false);
    vi.stubGlobal('$fetch', async () => {
      asked++;
      return { ...calendar };
    });
  });

  test('a day without study does not hide that there were none in a row', async () => {
    calendar = { ...calendar, streak: 0, days: [] };
    const { chart } = await charts();
    expect(chart('days').get('h2').classes()).toContain('is-out');
    expect(chart('days').get('h2').text()).toBe('0 days in a row');
  });
});

test('the first visit is the first step of the window of new decks', async () => {
  const page = mount(FirstVisit, { global });
  expect(page.get('h2').text()).toBe('Learn the words of what you watch');
  await page.get('[data-testid="study-way-list"]').trigger('click');
  expect(newDeck.useNewDeck().value).toEqual({ way: 'list' });
});
