// @vitest-environment happy-dom
import { mount, flushPromises } from '@vue/test-utils';
import { afterEach, expect, test, vi } from 'vitest';
import { ref } from 'vue';
import type { Media } from '@brigadasos/nadeshiko-sdk';
import TitleStatistics from './TitleStatistics.vue';

afterEach(() => vi.unstubAllGlobals());

test('shares one request across statistics plots, hides episode plots for single-episode titles, and refreshes on profile changes', async () => {
  vi.stubGlobal('useI18n', () => ({ t: (key: string) => key, locale: ref('en') }));
  vi.stubGlobal('useLocalePath', () => (path: string) => path);
  vi.stubGlobal('useFormat', () => ({ formatNumber: String }));
  const fetch = vi
    .fn()
    .mockResolvedValue({ episodes: [], curve: [], coverage: [], goals: [], difficulty: { bands: [] }, sampleSize: 0 });
  vi.stubGlobal('$fetch', fetch);

  const ep = (number: number) => ({
    number,
    label: `Ep ${number}`,
    name: '',
    locked: false,
    prepPath: `/media/example/episodes/${number}`,
    durationMs: 60000,
    pct: null,
    uniquePct: null,
    figures: null,
  });

  const wrapper = mount(TitleStatistics, {
    props: {
      media: { publicId: 'id', category: 'ANIME' } as Media,
      unitKey: 'animeList.episodes',
      title: 'Example',
      episodes: [ep(1)],
      personal: true,
      profileKey: 'one:1',
      backPath: '/media/example',
    },
    global: {
      stubs: {
        UiBaseIcon: true,
        UiSelectMenu: true,
        NuxtLink: { props: ['to'], template: '<a :href="to"><slot/></a>' },
      },
    },
  });
  await flushPromises();
  expect(wrapper.get('[data-testid=stats-back]').attributes('href')).toBe('/media/example');
  expect(wrapper.find('[data-testid=insight-ranked]').exists()).toBe(false);
  expect(wrapper.find('[data-testid=insight-distribution]').exists()).toBe(true);
  expect(wrapper.find('[data-testid=insight-understanding]').exists()).toBe(false);
  expect(wrapper.find('[data-testid=insight-reuse]').exists()).toBe(false);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch).toHaveBeenCalledWith(
    '/v1/search/comprehension/media/id/insights',
    expect.objectContaining({ method: 'POST' }),
  );

  await wrapper.setProps({ episodes: [ep(1), ep(2)], personal: false, profileKey: undefined });
  await flushPromises();
  expect(wrapper.find('[data-testid=insight-understanding]').exists()).toBe(true);
  expect(wrapper.find('[data-testid=insight-reuse]').exists()).toBe(true);
  expect(fetch).toHaveBeenLastCalledWith('/api/media/insights/id', expect.objectContaining({ method: 'GET' }));
  wrapper.unmount();
});
