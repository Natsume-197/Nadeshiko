// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { ref } from 'vue';
import { afterEach, expect, test, vi } from 'vitest';
import { userStore } from '@/stores/auth';
import { useVocabulary, type VocabularyOverview } from '~/composables/useVocabulary';
import SimilarMedia from './SimilarMedia.vue';

afterEach(() => {
  vi.unstubAllGlobals();
  userStore().isLoggedIn = false;
  const { overview, mediaComprehension } = useVocabulary();
  overview.value = null;
  mediaComprehension.value = {};
});

test('renders similar media cards with home-page cover style, links, and counts', async () => {
  const t = (key: string) => key;
  vi.stubGlobal('useI18n', () => ({ t, locale: ref('es') }));
  vi.stubGlobal('useFormat', () => ({ formatNumber: (n: number) => String(n) }));
  vi.stubGlobal('useLocalePath', () => (p: string) => p);
  vi.stubGlobal('useMediaName', () => ({ mediaName: (m: { nameEn: string }) => m.nameEn }));
  vi.stubGlobal(
    '$fetch',
    vi.fn(async (url: string) => {
      if (url.includes('/api/media/similar/')) {
        return {
          items: [
            {
              publicId: 'sim-1',
              slug: 'k-on',
              nameEn: 'K-On!',
              nameRomaji: 'K-On!',
              nameJa: 'けいおん！',
              category: 'ANIME',
              airingFormat: 'TV',
              seasonYear: 2009,
              segmentCount: 5000,
              episodeCount: 12,
              studio: 'Kyoto Animation',
              genres: ['Comedy', 'Music'],
              coverUrl: 'https://cdn.test/k-on.jpg',
              score: 0.82,
              reason: 'shared_genres',
            },
          ],
        };
      }
      return { items: [] };
    }),
  );

  const wrapper = mount(SimilarMedia, {
    props: { publicId: 'seed-1234567' },
    global: {
      mocks: { $t: t },
      stubs: {
        NuxtLink: { props: ['to'], template: '<a :href="to"><slot /></a>' },
        MediaCover: true,
        MediaCountLabel: true,
      },
    },
  });

  await flushPromises();

  const section = wrapper.get('[data-testid="media-similar"]');
  expect(section.text()).toContain('mediaSimilar.title');
  const card = section.get('[data-testid="media-similar-card"]');
  expect(card.get('a').attributes('href')).toBe('/media/k-on');
  expect(card.text()).toContain('K-On!');
  expect(card.text()).toContain('5000');
  expect(card.find('[data-testid="media-similar-reason"]').exists()).toBe(false);
  expect(card.find('[data-testid="media-similar-coverage"]').exists()).toBe(false);
  wrapper.unmount();
});

test('stays hidden when no similar items are returned', async () => {
  const t = (key: string) => key;
  vi.stubGlobal('useI18n', () => ({ t, locale: ref('en') }));
  vi.stubGlobal('useFormat', () => ({ formatNumber: (n: number) => String(n) }));
  vi.stubGlobal('useLocalePath', () => (p: string) => p);
  vi.stubGlobal('useMediaName', () => ({ mediaName: (m: { nameEn: string }) => m.nameEn }));
  vi.stubGlobal('$fetch', vi.fn().mockResolvedValue({ items: [] }));

  const wrapper = mount(SimilarMedia, {
    props: { publicId: 'seed-1234567' },
    global: {
      mocks: { $t: t },
      stubs: {
        NuxtLink: { props: ['to'], template: '<a :href="to"><slot /></a>' },
        MediaCover: true,
        MediaCountLabel: true,
      },
    },
  });

  await flushPromises();
  expect(wrapper.find('[data-testid="media-similar"]').exists()).toBe(false);
  wrapper.unmount();
});
