// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { expect, test, vi, afterEach } from 'vitest';
import MinuteChart from './MinuteChart.vue';

afterEach(() => vi.unstubAllGlobals());
test('selects the correct minute, skips silent minutes and resets the clip on a new selection', async () => {
  const request = vi.fn().mockResolvedValue({
    minutes: [
      { minute: 0, counts: [1, 1, 0], clips: ['a', 'b'] },
      { minute: 2, counts: [0, 0, 1], clips: ['c'] },
    ],
  });
  vi.stubGlobal('$fetch', request);
  vi.stubGlobal('useI18n', () => ({ t: (key: string) => key }));
  vi.stubGlobal('useLocalePath', () => (path: string) => path);
  const wrapper = mount(MinuteChart, {
    props: { episode: 0, duration: 180000, publicId: 'title' },
    global: {
      stubs: {
        UiBaseIcon: true,
        NuxtLink: { props: ['to'], template: '<a :href="to"><slot/></a>' },
      },
    },
  });
  await flushPromises();
  expect(request).toHaveBeenCalledWith(
    '/api/media/insights/title',
    expect.objectContaining({ query: { episode: 0 }, method: 'GET' }),
  );
  expect(wrapper.get('a').attributes('href')).toBe('/sentence/a');
  await wrapper.get('[aria-label="coverageChart.next"]').trigger('click');
  expect(wrapper.get('a').attributes('href')).toBe('/sentence/b');
  const minutes = wrapper.findAll('button[aria-pressed]');
  expect(minutes[1]?.attributes('disabled')).toBeDefined();
  await minutes[2]?.trigger('click');
  expect(wrapper.get('a').attributes('href')).toBe('/sentence/c');
  await wrapper.setProps({ profileKey: 'profile:2' });
  await flushPromises();
  expect(request).toHaveBeenLastCalledWith(
    '/v1/search/comprehension/media/title/insights',
    expect.objectContaining({ method: 'POST', query: { episode: 0 } }),
  );
  wrapper.unmount();
});
