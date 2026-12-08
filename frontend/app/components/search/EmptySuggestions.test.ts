// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

const sdk = {
  searchWords: vi.fn(),
  searchMedia: vi.fn(),
};
const capture = vi.fn();

vi.stubGlobal('useNadeshikoSdk', () => sdk);
vi.stubGlobal('usePostHog', () => ({ capture }));
vi.stubGlobal('useLocalePath', () => (path: string) => `/en${path}`);
vi.stubGlobal('useMediaName', () => ({ mediaName: (media: { nameEn: string }) => media.nameEn }));

import EmptySuggestions from './EmptySuggestions.vue';

const toradora = {
  publicId: 'm-tora',
  slug: 'toradora',
  nameJa: 'とらドラ！',
  nameRomaji: 'Toradora!',
  nameEn: 'Toradora!',
  coverUrl: '',
  category: 'ANIME',
};

const mounted: { unmount: () => void }[] = [];

async function render(query: string, alternates: string[] = []) {
  const wrapper = mount(EmptySuggestions, {
    props: { query, alternates },
    global: {
      mocks: { $t: (key: string, params?: Record<string, string>) => `${key}${params ? JSON.stringify(params) : ''}` },
      stubs: { NuxtLink: { props: ['to'], template: '<a :href="to"><slot /></a>' } },
    },
  });
  mounted.push(wrapper);
  await flushPromises();
  return wrapper;
}

beforeEach(() => {
  vi.clearAllMocks();
  sdk.searchWords.mockResolvedValue({ results: [] });
  sdk.searchMedia.mockResolvedValue({ media: [] });
});

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount();
});

describe('EmptySuggestions', () => {
  test('offers the spellings that have sentences, most first', async () => {
    sdk.searchWords.mockResolvedValue({
      results: [
        { word: 'さえる', isMatch: true, matchCount: 12, realMatchCount: 12, media: [] },
        { word: '冴える', isMatch: true, matchCount: 107, realMatchCount: 107, media: [] },
        { word: 'サエル', isMatch: false, matchCount: 0, realMatchCount: 0, media: [] },
      ],
    });
    const wrapper = await render('冴る', ['冴える', 'さえる']);

    expect(sdk.searchWords).toHaveBeenCalledWith({ query: { words: ['冴える', 'さえる'] } });
    expect(sdk.searchMedia).not.toHaveBeenCalled();
    const links = wrapper.findAll('[data-testid="search-empty-suggestion-word"]');
    expect(links.map((link) => link.attributes('href'))).toEqual([
      `/en/search/${encodeURIComponent('冴える')}`,
      `/en/search/${encodeURIComponent('さえる')}`,
    ]);

    await links[0]!.trigger('click');
    expect(capture).toHaveBeenCalledWith('search_empty_suggestion_clicked', {
      query: '冴る',
      kind: 'word',
      suggestion: '冴える',
    });
  });

  test('checks the other kana script of a kana query', async () => {
    await render('ねこ');
    expect(sdk.searchWords).toHaveBeenCalledWith({ query: { words: ['ネコ'] } });
  });

  test('shows nothing when no spelling has sentences', async () => {
    const wrapper = await render('冴る', ['冴える']);
    expect(wrapper.find('[data-testid="search-empty-suggestions"]').exists()).toBe(false);
  });

  test('links a title written in the search box to its page', async () => {
    sdk.searchMedia.mockResolvedValue({ media: [toradora] });
    const wrapper = await render('toradora');

    expect(sdk.searchWords).not.toHaveBeenCalled();
    const link = wrapper.get('[data-testid="search-empty-suggestion-title"]');
    expect(link.attributes('href')).toBe('/en/media/toradora');
    expect(link.text()).toContain('seeTitle');
  });

  test('searches the Japanese part inside the title written next to it', async () => {
    sdk.searchMedia.mockResolvedValue({
      media: [{ ...toradora, nameEn: 'One Piece', nameRomaji: 'One Piece', slug: 'one-piece', publicId: 'm-op' }],
    });
    const wrapper = await render('痛い one piece');

    expect(sdk.searchMedia).toHaveBeenCalledWith({ query: 'one piece', take: 3 });
    const link = wrapper.get('[data-testid="search-empty-suggestion-title"]');
    expect(link.attributes('href')).toBe(`/en/search/${encodeURIComponent('痛い')}?media=m-op`);
    expect(link.text()).toContain('wordInTitle');
  });

  test('ignores a title that does not contain what was typed', async () => {
    sdk.searchMedia.mockResolvedValue({ media: [toradora] });
    const wrapper = await render('tora dragon');
    expect(wrapper.find('[data-testid="search-empty-suggestion-title"]').exists()).toBe(false);
  });

  test('does not look up titles for short Latin text', async () => {
    await render('abc');
    expect(sdk.searchMedia).not.toHaveBeenCalled();
  });
});
