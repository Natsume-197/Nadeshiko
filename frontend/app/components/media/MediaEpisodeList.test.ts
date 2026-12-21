// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { ref } from 'vue';
import { afterEach, expect, test, vi } from 'vitest';
import MediaEpisodeList from './MediaEpisodeList.vue';

afterEach(() => vi.unstubAllGlobals());

test('preserves order, progress, links and localized coverage', async () => {
  const source = ref('');
  const t = (key: string) => key;
  vi.stubGlobal('usePrepOpenSource', () => source);
  vi.stubGlobal('useI18n', () => ({ t, locale: ref('es') }));
  vi.stubGlobal('useLocalePath', () => (path: string) => path);
  vi.stubGlobal('useFormat', () => ({ formatNumber: (n: number) => String(n) }));
  const episodes = [2, 1].map((number) => ({
    number,
    label: 'Ep ' + number,
    prepPath: '/episodes/' + number,
    locked: false,
    next: number === 2,
    seen: number === 1,
    durationMs: 60000,
    coverage: 89.9,
  }));
  const wrapper = mount(MediaEpisodeList, {
    props: { episodes, showCoverage: true },
    global: {
      mocks: { $t: t },
      stubs: { UiBaseIcon: true, NuxtLink: { props: ['to'], template: '<button :data-path="to"><slot /></button>' } },
    },
  });
  const rows = wrapper.findAll('[data-testid="media-episodes-row"]');
  const links = wrapper.findAll('button');
  expect(links[0]!.attributes('data-path')).toBe('/episodes/2');
  expect(rows[0]!.text()).toContain('mediaEpisodes.next');
  expect(rows[1]!.get('[data-testid="media-episodes-seen"]').text()).toBe('mediaEpisodes.seen');
  expect(rows[1]!.get('[data-testid="media-episodes-pct"]').text()).toContain('89,9%');
  await links[0]!.trigger('click');
  expect(source.value).toBe('list');
  await wrapper.setProps({ episodes: episodes.map((row) => ({ ...row, coverage: null })) });
  expect(wrapper.find('[data-testid="media-episodes-pct"]').exists()).toBe(false);
  wrapper.unmount();
});
