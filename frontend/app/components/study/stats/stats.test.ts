// @vitest-environment happy-dom
import { enableAutoUnmount, mount } from '@vue/test-utils';
import { afterEach, describe, expect, test, vi } from 'vitest';
import type { Component } from 'vue';
import {
  cardStats,
  studyHistory as history,
  studyStats as stats,
  TODAY,
  wordsKnown,
} from '../../../../test/study-fixtures';
import { importedByNuxt, studyComponents, studyStubs } from '../../../../test/study-components';
import { studyI18n, studyI18nPlugin } from '../../../../test/study-i18n';
import * as dayTexts from '~/composables/useDayTexts';
import * as pickedMark from '~/composables/usePickedMark';
import Added from './Added.vue';
import Buttons from './Buttons.vue';
import Calendar from './Calendar.vue';
import Counts from './Counts.vue';
import Due from './Due.vue';
import Hours from './Hours.vue';
import Known from './Known.vue';
import Lengths from './Lengths.vue';
import Percents from './Percents.vue';
import Retention from './Retention.vue';
import Reviews from './Reviews.vue';
import Today from './Today.vue';

importedByNuxt(dayTexts, pickedMark);
vi.stubGlobal('useI18n', () => studyI18n);
vi.stubGlobal('useFormat', () => ({
  formatNumber: (value: number) => value.toLocaleString('en'),
  formatPercent: (value: number) => `${Math.round(value * 1000) / 10}%`,
}));
vi.stubGlobal('useRouter', () => ({ push: vi.fn() }));
vi.stubGlobal('useLocalePath', () => (to: unknown) => to);
const NuxtLink = { props: ['to'], template: '<a :href="href(to)"><slot /></a>', methods: { href } };
function href({ path, query }: { path: string; query: Record<string, string> }) {
  return `${path}?${new URLSearchParams(query)}`;
}
vi.stubGlobal('resolveComponent', () => NuxtLink);
enableAutoUnmount(afterEach);

const plain = (text: string | undefined) => (text ?? '').replace(/\s+/g, ' ').trim();
/** What each part of something says, with a space between them. */
const partsOf = (one: { element: Element } | undefined) =>
  plain([...(one?.element.children ?? [])].map((part) => part.textContent).join(' '));

function show(chart: Component, props: Record<string, unknown>) {
  const box = mount(chart, {
    props,
    global: { plugins: [studyI18nPlugin], components: studyComponents, stubs: { ...studyStubs, NuxtLink } },
  });
  const slider = (nth = 0) => box.findAll('[role="slider"]')[nth];
  return {
    box,
    head: () => partsOf(box.get('.panel__head')),
    /** What the chart says, with the arrows on it or not. */
    says: (nth?: number) => plain(slider(nth)?.attributes('aria-valuetext')),
    key: (key: string, nth?: number) => slider(nth)?.trigger('keydown', { key }),
    bars: () => box.findAll('.bars__plot > span').map((bar) => bar.findAll('i').length),
    axis: () => box.findAll('.bars__axis span').map((one) => plain(one.text())),
    facts: () =>
      Object.fromEntries(box.findAll('dl > div').map((one) => [one.get('dt').text(), plain(one.get('dd').text())])),
    legend: () => box.findAll('.legend li').map((one) => plain(one.text())),
  };
}

describe('today', () => {
  test('says how many cards, how long each one took, the failed ones and how the mature ones went', () => {
    const { box, legend, head } = show(Today, { today: history().today });
    expect(head()).toBe('Today 6 min');
    expect(box.findAll('.figures li').map((one) => plain(one.text()))).toEqual([
      '24 cards',
      '15 sec each',
      '3 failed',
      '100% right on mature',
    ]);
    expect(legend()).toEqual(['Learning 12', 'Reviews 10', 'Relearning 2']);
  });

  test('does not make up what is not known', () => {
    const { today } = history();
    const { box, head } = show(Today, {
      today: { ...today, seconds: 0, kinds: { ...today.kinds, mature: 0 }, right: 0 },
    });
    expect(head()).toBe('Today');
    expect(box.findAll('.figures b').map((one) => one.text())).toEqual(['24', '–', '3', '–']);
  });

  test('without answers says that there is nothing yet', () => {
    const { box } = show(Today, { today: { ...history().today, answers: 0 } });
    expect(box.text()).toContain('Nothing yet');
    expect(box.find('.figures').exists()).toBe(false);
  });
});

describe('what is to come', () => {
  test('has a bar a day, with the late cards today', async () => {
    const { says, key, bars, axis, facts, head } = show(Due, { cards: cardStats(), range: 30 });
    expect(bars()).toHaveLength(30);
    expect(axis()).toEqual(['Today', 'in 1 month']);
    expect(says()).toBe('Today · 12 cards · 12 in all');
    // The ones of day 40 are not of this month.
    expect(facts()).toEqual({ Total: '18', Average: '1 a day', Tomorrow: '6', 'Daily load': '12 a day' });

    await key('ArrowRight');
    expect(says()).toBe('Tomorrow · 6 cards · 18 in all');
    expect(head()).toContain('Tomorrow · 6 cards · 18 in all');
  });

  test('with the backlog has each late card on its day', async () => {
    const { box, says, key, axis } = show(Due, { cards: cardStats(), range: 30 });
    await box.get('[data-testid="study-stats-late"]').trigger('click');
    expect(axis()).toEqual(['20 days ago', 'in 1 month']);
    // Today and tomorrow are one bar now, and the arrows begin at it.
    expect(says()).toBe('Mar 10 – 11 · 16 cards · 18 in all');
    await key('Home');
    expect(says()).toBe('Feb 18 – 19 · 2 cards · 2 in all');
  });

  test('goes up to the last card when all is asked for', () => {
    const { says, bars, axis, facts } = show(Due, { cards: cardStats(), range: 'all' });
    expect(bars()).toHaveLength(21);
    expect(axis()).toEqual(['Today', 'in 1.3 months']);
    expect(facts().Total).toBe('100');
    expect(says()).toBe('Mar 10 – 11 · 18 cards · 18 in all');
  });

  test('has no backlog to show when nothing is late', () => {
    const { box } = show(Due, { cards: cardStats({ due: [[2, 5]] }), range: 30 });
    expect(box.find('[data-testid="study-stats-late"]').exists()).toBe(false);
  });
});

describe('the calendar', () => {
  const cell = (box: ReturnType<typeof show>['box'], day: number) => box.find(`[data-mark="${day}"]`);

  test('has the days of this year, and those to come in it say nothing', async () => {
    const { box, says, head, key } = show(Calendar, { history: history(), deck: null });
    expect(head()).toBe('Calendar 12 days in a row 2026');
    expect(says()).toBe('Today · 24 cards');
    expect(cell(box, TODAY).classes()).toContain('is-today');
    expect(cell(box, TODAY + 1).exists()).toBe(false);
    // From 1 January.
    expect(cell(box, TODAY - 68).exists()).toBe(true);
    expect(cell(box, TODAY - 69).exists()).toBe(false);
    await key('ArrowUp');
    expect(says()).toBe('Yesterday · 100 cards');
    await key('End');
    expect(says()).toBe('Today · 24 cards');
  });

  test('goes back year by year up to the first answer', async () => {
    const { box, says } = show(Calendar, { history: history(), deck: null });
    const [before, after] = ['before', 'after'].map((way) => box.get(`[data-testid="study-stats-year-${way}"]`));
    expect(after?.attributes('disabled')).toBeDefined();
    await before?.trigger('click');
    expect(box.get('.calendar__year').text()).toContain('2025');
    expect(before?.attributes('disabled')).toBeDefined();
    expect(cell(box, TODAY - 400).attributes('data-level')).toBe('4');
    expect(says()).toBe('Dec 31 · 0 cards');
    await after?.trigger('click');
    expect(says()).toBe('Today · 24 cards');
  });
});

describe('the reviews', () => {
  test('are in parts by what the cards were, and the numbers of a day go beside their names', async () => {
    const { says, bars, axis, facts, legend, key } = show(Reviews, { stats: stats(), since: TODAY - 400 });
    expect(bars()).toEqual(Array(30).fill(4));
    expect(axis()).toEqual(['1 month ago', 'Today']);
    expect(says()).toBe('Today · 20 cards · 600 in all');
    expect(legend()).toEqual(['Mature', 'Young', 'Relearning', 'Learning']);
    expect(facts()).toEqual({
      Total: '600',
      'Days studied': '30 of 30',
      Average: '20 a day',
      'When you study': '20 a day',
    });
    await key('Home');
    expect(says()).toBe('Feb 9 · 20 cards · 20 in all');
    expect(legend()).toEqual(['Mature 5', 'Young 10', 'Relearning 1', 'Learning 4']);
  });

  test('can be told by how long they took', async () => {
    const { box, says, facts, legend, key } = show(Reviews, { stats: stats(), since: TODAY - 400 });
    await box.get('[data-testid="study-stats-shown-time"]').setValue();
    expect(says()).toBe('Today · 10 min · 5 hr in all');
    expect(facts()).toEqual({
      Total: '5 hr',
      'Days studied': '30 of 30',
      Average: '10 min a day',
      'Each answer': '30 sec',
    });
    expect(box.findAll('.bars__scale span').map((one) => one.text())).toEqual(['10m', '5m']);
    await key('End');
    expect(legend()).toEqual(['Mature 3m', 'Young 5m', 'Relearning 30s', 'Learning 2m']);
  });

  test('of long days have hours at the side', async () => {
    const { box } = show(Reviews, { stats: stats(364), since: TODAY - 400 });
    await box.get('[data-testid="study-stats-shown-time"]').setValue();
    expect(box.findAll('.bars__scale span').map((one) => one.text())).toEqual(['4h', '2h']);
  });

  test('of someone who has just begun count their days, not the whole range', () => {
    const points = stats().points.map((point, i) => (i < 28 ? { ...point, answers: none, minutes: none } : point));
    const { facts } = show(Reviews, { stats: stats(30, { points, studied: 2 }), since: TODAY - 3 });
    expect(facts()).toMatchObject({ 'Days studied': '2 of 4', Average: '10 a day', 'When you study': '20 a day' });
  });
  const none = { learning: 0, relearning: 0, young: 0, mature: 0 };
});

describe('the cards of each kind', () => {
  test('lead to them, of the deck that is being looked at', () => {
    const { box, head } = show(Counts, { counts: cardStats().counts, deck: 7 });
    expect(head()).toBe('Card counts 100 cards');
    const lines = box.findAll('.counts__line');
    expect(lines.map((line) => plain(line.text()))).toEqual([
      'New 4 4%',
      'Learning 2 2%',
      'Relearning 1 1%',
      'Young 30 30%',
      'Mature 60 60%',
      'Suspended 3 3%',
    ]);
    expect(lines.map((line) => line.attributes('href')?.replace('/study/cards?', ''))).toEqual([
      'filter=new&deck=7',
      'filter=learning&deck=7',
      // Browse has them among the ones that are being learned.
      'filter=learning&deck=7',
      'filter=young&deck=7',
      'filter=mature&deck=7',
      'filter=paused&deck=7',
    ]);
    expect(box.findAll('circle')).toHaveLength(6);
  });

  test('has the ones known already apart from the mature, when there are some', () => {
    const { box } = show(Counts, { counts: { ...cardStats().counts, known: 5 }, deck: null });
    const known = box.get('[data-testid="study-stats-counts-known"]');
    expect(plain(known.text())).toBe('Already knew 5 4.8%');
    expect(known.attributes('href')).toBe('/study/cards?filter=known');
  });

  test('has those that wait for tomorrow only when there are some, and they lead nowhere', () => {
    const { box } = show(Counts, { counts: { ...cardStats().counts, new: 0, buried: 5 }, deck: null });
    const buried = box.get('[data-testid="study-stats-counts-buried"]');
    expect([buried.element.tagName, plain(buried.text())]).toEqual(['SPAN', 'Buried 5 5%']);
    expect(box.get('[data-testid="study-stats-counts-new"]').attributes('href')).toBe('/study/cards?filter=new');
    expect(box.findAll('circle')).toHaveLength(6);
  });
});

const choose = (box: ReturnType<typeof show>['box'], option: string) => box.get('select').setValue(option);

describe('the lengths of days', () => {
  test('leave out the longest ones until the reader wants them all', async () => {
    const { box, head, says, bars, axis, key } = show(Lengths, {
      title: 'Review intervals',
      spread: cardStats().intervals,
    });
    expect(head()).toContain('Median 20 days');
    expect(box.findAll('option').map((one) => one.text())).toEqual(['1 month', '50%', '95%', 'All']);
    // One of a hundred cards in ten comes back after more than a year.
    expect(says()).toBe('1–14 days · 40 cards · 40 in all');
    await choose(box, '50%');
    expect([bars().length, axis()]).toEqual([20, ['1 day', '10 days', '20 days']]);
    expect(says()).toBe('1 day · 40 cards · 40 in all');
    await key('End');
    expect(says()).toBe('20 days · 50 cards · 90 in all');
    await choose(box, 'All');
    await key('End');
    expect(says()).toContain('10 cards · 100 in all');
  });

  test('of a single day have one bar with its name under it', () => {
    const { bars, axis } = show(Lengths, { title: 'Card stability', spread: [[1, 9]] });
    expect([bars(), axis()]).toEqual([[1], ['1 day']]);
  });
});

describe('the percents', () => {
  test('are in tens, with the median of what is hard and the average of what is remembered', async () => {
    const hard = show(Percents, { title: 'Card difficulty', percents: cardStats().difficulty, hard: true });
    expect(hard.head()).toContain('Median 40%');
    expect(hard.bars()).toEqual([0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
    const recall = show(Percents, { title: 'Card retrievability', percents: cardStats().recall });
    expect(recall.head()).toContain('Average 90%');
    await recall.key('End');
    expect(recall.says()).toBe('90% – 100% · 50 cards');
    expect(recall.axis()).toEqual(['0%', '50%', '100%']);
  });

  test('can be seen closer, where most of the cards are', async () => {
    const percents = Array.from({ length: 100 }, (_, percent) => (percent === 5 ? 1 : percent >= 90 ? 10 : 0));
    const { box, bars, axis } = show(Percents, { title: 'Card retrievability', percents });
    await choose(box, '50%');
    expect(bars()).toHaveLength(6);
    expect(axis()).toEqual(['92%', '95%', '98%']);
  });
});

describe('the retention', () => {
  const rows = (box: ReturnType<typeof show>['box']) =>
    box.findAll('tr').map((row) => row.findAll('th, td').map((cell) => cell.text()));

  test('has the goal, and what was remembered in each time', () => {
    const { box, head } = show(Retention, { memory: history().memory, goal: 0.9 });
    expect(head()).toContain('Goal 90%');
    expect(rows(box).slice(0, 4)).toEqual([
      ['', 'Young', 'Mature', 'All', 'Count'],
      ['Today', '83%', '100%', '90%', '10'],
      ['Yesterday', '–', '–', '–', '0'],
      ['Last week', '88%', '94%', '90%', '150'],
    ]);
  });

  test('of the cards of a kind has how many went well and how many did not', async () => {
    const { box } = show(Retention, { memory: history().memory, goal: 0.9 });
    await box.get('[data-testid="study-stats-memory-mature"]').setValue();
    expect(rows(box).slice(0, 3)).toEqual([
      ['', 'Pass', 'Fail', 'Retention'],
      ['Today', '4', '0', '100%'],
      ['Yesterday', '0', '0', '–'],
    ]);
  });
});

describe('the hours', () => {
  test('are two charts with one mark: how many answers and how many of them right', async () => {
    const { box, says, key } = show(Hours, { hours: stats().hours });
    // The second one says nothing more, so it is only for the eyes.
    expect(box.findAll('[role="slider"]')).toHaveLength(1);
    expect(says()).toBe('12:00 AM · 0 cards');
    await box.findAll('.bars__plot')[1]?.findAll('[data-mark]')[21]?.trigger('pointermove');
    expect(says()).toBe('9:00 PM · 400 cards · 90% right');
    expect(box.findAll('.bars__plot .is-picked')).toHaveLength(2);
    await key('ArrowRight');
    expect(says()).toBe('10:00 PM · 0 cards');
  });
});

describe('the answer buttons', () => {
  test('have the same scale for the three kinds of cards', async () => {
    const { box, key, head } = show(Buttons, { buttons: stats().buttons });
    expect(box.findAll('.bars__scale').map((one) => one.text())).toEqual(['8040', '8040', '8040']);
    expect(box.findAll('.buttons p').map(partsOf)).toEqual([
      'Learning 85% right',
      'Young 88% right',
      'Mature 95% right',
    ]);
    expect(
      box
        .findAll('.bars__labels')[0]
        ?.findAll('span')
        .map((one) => one.text()),
    ).toEqual(['Again', 'Hard', 'Good', 'Easy']);
    await key('End', 1);
    expect(head()).toContain('Young · Easy · 10 cards');
  });

  test('are two for who answers with two', () => {
    const buttons = { learning: [3, 0, 9, 0], young: [1, 0, 9, 0], mature: [0, 0, 0, 0] };
    const { box } = show(Buttons, { buttons });
    expect(
      box
        .findAll('.bars__labels')[0]
        ?.findAll('span')
        .map((one) => one.text()),
    ).toEqual(["Didn't know", 'Knew it']);
    expect(partsOf(box.findAll('.buttons p')[2])).toBe('Mature – right');
  });
});

describe('what was added', () => {
  test('is on its days, up to today', async () => {
    const { says, bars, axis, facts, key } = show(Added, { cards: cardStats(), range: 30 });
    expect(bars()).toHaveLength(30);
    expect(axis()).toEqual(['1 month ago', 'Today']);
    expect(says()).toBe('Today · 5 cards · 12 in all');
    expect(facts()).toEqual({ Total: '12 cards', Average: '0 a day' });
    await key('ArrowLeft');
    expect(says()).toBe('Yesterday · 0 cards · 7 in all');
  });

  test('goes back to the first card when all is asked for', () => {
    const { bars, axis, facts } = show(Added, { cards: cardStats(), range: 'all' });
    expect(bars()).toHaveLength(15);
    expect(axis()).toEqual(['3.3 months ago', 'Today']);
    expect(facts().Total).toBe('100 cards');
  });
});

describe('the words that are known', () => {
  test('are told with how many more they are than when the range began', () => {
    const { head, says, axis } = show(Known, { words: wordsKnown(), failed: false });
    expect(head()).toBe('Learned by reviewing 1,230 words · +230');
    expect(says()).toBe('Today · 1,230 words');
    expect(axis()).toEqual(['1 month ago', 'Today']);
  });

  test('of all the time, or as many as before, say only how many', () => {
    expect(show(Known, { words: wordsKnown('all'), failed: false }).head()).toBe('Learned by reviewing 1,230 words');
    expect(show(Known, { words: wordsKnown(30, [9, 9]), failed: false }).head()).toBe('Learned by reviewing 9 words');
  });

  test('wait on their own, and can fail on their own', async () => {
    const { box } = show(Known, { words: null, failed: false });
    expect(box.find('[role="status"]').exists()).toBe(true);
    await box.setProps({ failed: true });
    await box.get('[role="alert"] button').trigger('click');
    expect(box.emitted('retry')).toHaveLength(1);
  });
});
