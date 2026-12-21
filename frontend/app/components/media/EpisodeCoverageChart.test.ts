// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { expect, test, vi, beforeEach, afterEach } from 'vitest';
import { ref } from 'vue';
import EpisodeCoverageChart from './EpisodeCoverageChart.vue';

const mobile = ref(false);
vi.mock('@vueuse/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@vueuse/core')>()),
  useMediaQuery: () => mobile,
}));
beforeEach(() => {
  mobile.value = false;
  window.localStorage.clear();
  vi.stubGlobal('useI18n', () => ({ t: (key: string) => key, locale: ref('en') }));
  vi.stubGlobal('useFormat', () => ({ formatNumber: String }));
});
afterEach(() => vi.unstubAllGlobals());

function episode(number: number) {
  return {
    number,
    label: 'Ep ' + number,
    name: 'Spoiler',
    locked: number === 2,
    prepPath: '/episodes/' + number,
    durationMs: 60000,
    pct: 70 + number,
    uniquePct: 40 + number,
    figures: {
      episode: number,
      words: number * 100,
      uniqueWords: 75,
      charsPerMinute: 320,
      estimates: { k1000: 30, k3000: 60, k5000: 70 + number * 5, k10000: 95 },
      durationMs: 60000,
      speechMs: 30000,
      segments: 10,
      averageSegmentChars: 12,
      difficulty: 'easy' as const,
      thumbnailUrl: null,
    },
  };
}
function show() {
  return mount(EpisodeCoverageChart, {
    props: { episodes: [episode(2), episode(1)], category: 'AUDIOBOOK', personal: false, titleCoverage: 71.7 },
    global: {
      stubs: {
        UiBaseIcon: true,
        UiSelectMenu: {
          name: 'UiSelectMenu',
          props: ['modelValue', 'options'],
          template:
            "<button @click=\"$emit('update:modelValue','k1000')\">{{ modelValue }} {{ options.length }}</button>",
        },
        NuxtLink: { props: ['to'], template: '<a :href="to"><slot /></a>' },
      },
    },
  });
}
test('guests see estimates in episode order with rounded mean and links', async () => {
  const wrapper = show();
  expect(wrapper.get('h2').text()).toBe('coverageChart.chapters');
  expect(wrapper.get('button').text()).toBe('k5000 4');
  expect(wrapper.text()).toContain('78%');
  expect(wrapper.find('[data-testid="chart-settings"]').exists()).toBe(false);
  expect(wrapper.find('[data-testid="coverage-legend"]').exists()).toBe(false);
  const links = wrapper.findAll('a[aria-label]');
  expect(links.map((a) => a.attributes('href'))).toEqual(['/episodes/1', '/episodes/2']);
  await links[1]!.trigger('focus');
  const tip = wrapper.get('[role="tooltip"]');
  expect(tip.text()).toContain('80%');
  expect(tip.text()).not.toContain('Spoiler');
  expect(tip.text()).not.toContain('42%');
  await wrapper.get('button').trigger('click');
  expect(wrapper.text()).toContain('30%');
  expect(wrapper.find('[role="tooltip"]').exists()).toBe(false);
});
test('personal coverage follows the profile and has an optional distinct-word line', async () => {
  const wrapper = show();
  await wrapper.setProps({ personal: true, category: 'ANIME' });
  expect(wrapper.get('button').text()).toBe('mine 5');
  expect(wrapper.text()).toContain('72%');
  await wrapper.get('input').setValue(true);
  expect(wrapper.find('path.text-sky-500').exists()).toBe(true);
  await wrapper.setProps({ personal: false });
  expect(wrapper.get('button').text()).toBe('k5000 4');
  expect(wrapper.find('input').exists()).toBe(false);
});
test('single episodes and insufficient data leave no empty card', async () => {
  const wrapper = show();
  await wrapper.setProps({ episodes: [episode(1)] });
  expect(wrapper.find('section').exists()).toBe(false);
  await wrapper.setProps({ episodes: [episode(1), { ...episode(2), figures: null }] });
  expect(wrapper.find('section').exists()).toBe(false);
});

function series(length: number) {
  return Array.from({ length }, (_, i) => ({
    ...episode((i % 5) + 1),
    number: i + 1,
    prepPath: '/episodes/' + (i + 1),
  }));
}

test('arrows, range selector and full trend stay in sync through the last partial block', async () => {
  const wrapper = show();
  await wrapper.setProps({ episodes: series(101) });
  const links = () => wrapper.findAll('a[aria-label]');
  const trend = wrapper.get('[data-testid="coverage-trend"]');
  const fullPath = trend.get('path').attributes('d');
  const previous = wrapper.get('[data-testid="coverage-prev"]');
  const next = wrapper.get('[data-testid="coverage-next"]');
  expect(previous.attributes('disabled')).toBeDefined();
  expect(links()).toHaveLength(25);
  expect(trend.findAll('button')).toHaveLength(5);
  await next.trigger('click');
  expect(links()[0]?.attributes('href')).toBe('/episodes/26');
  expect(trend.findAll('button')[1]?.attributes('aria-pressed')).toBe('true');
  await trend.findAll('button')[4]!.trigger('click');
  expect(links()).toHaveLength(1);
  expect(links()[0]?.attributes('href')).toBe('/episodes/101');
  expect(next.attributes('disabled')).toBeDefined();
  expect(trend.get('path').attributes('d')).toBe(fullPath);
  await previous.trigger('click');
  expect(links()[0]?.attributes('href')).toBe('/episodes/76');
  wrapper.findAllComponents({ name: 'UiSelectMenu' })[1]!.vm.$emit('update:modelValue', 50);
  await wrapper.vm.$nextTick();
  expect(links()[0]?.attributes('href')).toBe('/episodes/51');
});
test('mobile uses blocks of ten and resizing keeps the selected position visible', async () => {
  mobile.value = true;
  const wrapper = show();
  await wrapper.setProps({ episodes: series(200) });
  expect(wrapper.findAll('a[aria-label]')).toHaveLength(10);
  const ranges = wrapper.get('[data-testid="coverage-trend"]').findAll('button');
  expect(ranges).toHaveLength(20);
  await ranges[19]!.trigger('click');
  expect(wrapper.get('a[aria-label]').attributes('href')).toBe('/episodes/191');
  mobile.value = false;
  await wrapper.vm.$nextTick();
  expect(wrapper.get('a[aria-label]').attributes('href')).toBe('/episodes/176');
  expect(wrapper.find('a[href="/episodes/191"]').exists()).toBe(true);
  await wrapper.setProps({ episodes: series(25) });
  expect(wrapper.find('[data-testid="coverage-trend"]').exists()).toBe(false);
  expect(wrapper.find('[data-testid="coverage-next"]').exists()).toBe(false);
});

test('a block with no measurements shows a message and allows returning to the data', async () => {
  const wrapper = show();
  await wrapper.setProps({ episodes: [...series(25), { ...episode(26), figures: null }] });
  await wrapper.get('[data-testid="coverage-next"]').trigger('click');
  expect(wrapper.text()).toContain('coverageChart.empty');
  await wrapper.get('[data-testid="coverage-prev"]').trigger('click');
  expect(wrapper.findAll('a[aria-label]')).toHaveLength(25);
});

test('uses a smooth sage-to-amber gradient across main and trend charts', async () => {
  const wrapper = show();
  await wrapper.setProps({ episodes: series(50) });
  const main = wrapper.get('path[stroke-width="2.5"]');
  const mini = wrapper.get('[data-testid="coverage-trend"] path');
  expect(main.attributes('stroke')).toContain('url(#');
  expect(mini.attributes('stroke')).toBe(main.attributes('stroke'));
  const stops = wrapper.findAll('linearGradient[id$="-line"] stop').map((s) => s.attributes('stop-color'));
  expect(stops).toEqual(['#52b788', '#e5a13e', '#e06c50']);
  wrapper.unmount();
});

test('compact coverage has one statistics link and uses the same reference as sentence insights', async () => {
  const wrapper = show();
  await wrapper.setProps({ compact: true, statsPath: '/media/book/stats' });
  expect(wrapper.get('[data-testid=media-statistics]').attributes('href')).toBe('/media/book/stats');
  expect(wrapper.get('a[aria-label]').attributes('aria-label')).toContain('30%');
  expect(wrapper.find('[data-testid=chart-settings]').exists()).toBe(false);
  await wrapper.setProps({ personal: true });
  expect(wrapper.get('a[aria-label]').attributes('aria-label')).toContain('71%');
  wrapper.unmount();
});
