// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { expect, test, vi, beforeEach, afterEach } from 'vitest';
import { ref } from 'vue';
import { recordVisit } from './coverageVisits';
import MediaInsightPlot from './MediaInsightPlot.vue';

const data = {
  episodes: [
    { episode: 1, understood: 1, one: 1, more: 2, fresh: 5, repeated: 0, difficulty: 55, peak: 90, wpm: null },
  ],
  difficulty: { mean: 55, lexical: true, bands: [0, 1, 2, 1, 0] },
  coverage: [
    { words: 0, pct: 0 },
    { words: 500, pct: 60 },
  ],
  goals: [],
  sampleSize: 4,
  sampled: true,
  curve: [
    { words: 0, readable: 1, byFrequency: 1 },
    { words: 5, readable: 3, byFrequency: 2 },
  ],
};
const request = vi.fn();
beforeEach(() => {
  request.mockReset().mockResolvedValue(data);
  vi.stubGlobal('$fetch', request);
  vi.stubGlobal('useI18n', () => ({
    t: (key: string, args?: { days?: string }) => key + (args?.days ?? ''),
    locale: ref('en'),
  }));
  vi.stubGlobal('useLocalePath', () => (path: string) => path);
  vi.stubGlobal('useFormat', () => ({ formatNumber: String }));
});
afterEach(() => vi.unstubAllGlobals());
function renderPlot() {
  return mount(MediaInsightPlot, {
    props: { publicId: 'abc', metric: 'understanding', episodes: [{ number: 1, label: 'Ep 1', prepPath: '/one' }] },
    global: { stubs: { UiBaseIcon: true, NuxtLink: { props: ['to'], template: '<a :href="to"><slot/></a>' } } },
  });
}
test('shares a reference request across metrics and preserves episode links', async () => {
  const wrapper = renderPlot();
  await flushPromises();
  expect(request).toHaveBeenCalledWith('/api/media/insights/abc', expect.objectContaining({ method: 'GET' }));
  expect(wrapper.text()).toContain('mediaInsights.reference');
  expect(wrapper.get('button').attributes('aria-label')).toContain('i+2+ 50%');
  expect(wrapper.findAll('a').some((a) => a.attributes('href') === '/one')).toBe(true);
  await wrapper.setProps({ metric: 'potential' });
  expect(wrapper.text()).toContain('mediaInsights.sample');
  expect(wrapper.get('[role=status]').text()).toContain('75%');
  await wrapper.get('button[aria-label]').trigger('click');
  expect(wrapper.get('[role=status]').text()).toContain('25%');
  await wrapper.setProps({ metric: 'pace' });
  expect(wrapper.text()).toContain('mediaInsights.empty');
  expect(request).toHaveBeenCalledTimes(1);
  wrapper.unmount();
});
test('retries failed requests and reloads when vocabulary changes', async () => {
  request.mockRejectedValueOnce(new Error());
  const wrapper = renderPlot();
  await flushPromises();
  await wrapper.get('button').trigger('click');
  await flushPromises();
  expect(wrapper.text()).toContain('mediaInsights.reference');
  await wrapper.setProps({ profileKey: 'user-v2' });
  await flushPromises();
  expect(request).toHaveBeenLastCalledWith(
    '/v1/search/comprehension/media/abc/insights',
    expect.objectContaining({ method: 'POST' }),
  );
  expect(wrapper.text()).toContain('coverageChart.mine');
  wrapper.unmount();
});

test('switches from the mean and peak to a title-wide breakdown and coverage', async () => {
  const wrapper = renderPlot();
  await flushPromises();
  await wrapper.setProps({ metric: 'difficulty' });
  expect(wrapper.text()).toContain('mediaInsights.lexical');
  expect(wrapper.text()).toContain('90');
  await wrapper.setProps({ metric: 'distribution' });
  expect(wrapper.text()).toContain('50%');
  await wrapper.setProps({ metric: 'ranked' });
  expect(wrapper.get('[role=status]').text()).toContain('60%');
  await wrapper.setProps({ metric: 'potential' });
  expect(wrapper.get('[role=status]').text()).toContain('50%');
  wrapper.unmount();
});
test('records at most one actual visit per day per title and account', () => {
  localStorage.clear();
  const first = new Date(2026, 1, 1);
  const next = new Date(2026, 1, 3);
  recordVisit('a', 30, first);
  recordVisit('a', 32, first);
  expect(recordVisit('b', 10, first)).toHaveLength(1);
  expect(recordVisit('a', 31, next).map((v) => v.pct)).toEqual([32, 31]);
  expect(recordVisit('a', undefined, next)).toEqual([]);
});

test('projects the first crossing by whole days and recalculates locally', async () => {
  request.mockResolvedValueOnce({
    ...data,
    sampleSize: 100,
    curve: [
      { words: 0, readable: 75, byFrequency: 75 },
      { words: 200, readable: 82, byFrequency: 80 },
      { words: 211, readable: 85, byFrequency: 83 },
    ],
  });
  const wrapper = renderPlot();
  await flushPromises();
  await wrapper.setProps({ metric: 'potential' });
  expect(wrapper.get('[role=status]').text()).toContain('82%');
  await wrapper.get('[data-testid=projection-time]').trigger('click');
  const result = () => wrapper.get('[data-testid=projection-result]').text();
  expect(result()).toContain('22 days');
  await wrapper.get('[data-testid=projection-rate]').setValue('20');
  expect(result()).toContain('11 days');
  await wrapper.get('[data-testid=projection-rate]').setValue('custom');
  await wrapper.get('[data-testid=projection-custom]').setValue('0');
  expect(wrapper.text()).toContain('mediaInsights.validRate');
  await wrapper.get('[data-testid=projection-custom]').setValue('7');
  expect(result()).toContain('31 days');
  await wrapper.get('[data-testid=projection-target]').setValue('75');
  expect(result()).toContain('mediaInsights.reached');
  await wrapper.get('[data-testid=projection-target]').setValue('95');
  expect(wrapper.text()).toContain('mediaInsights.unreached');
  await wrapper.get('[data-testid=projection-words]').trigger('click');
  expect(wrapper.get('[role=status]').text()).toContain('82%');
  expect(request).toHaveBeenCalledTimes(1);
  wrapper.unmount();
});
