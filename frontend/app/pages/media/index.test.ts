// @vitest-environment happy-dom
import { mount, flushPromises } from '@vue/test-utils';
import { describe, test, expect, beforeEach, afterEach, vi } from 'vitest';
import { defineComponent, reactive, ref } from 'vue';

// Normalize URL state before rendering. An explicit category overrides category hiding,
// but individually hidden titles stay hidden.
const route = reactive<{ query: Record<string, unknown>; params: Record<string, unknown> }>({ query: {}, params: {} });
const hiddenMediaIds = ref<string[]>([]);
const hasHiddenCategories = ref(false);
const hiddenCategoryNames = ref<string[]>([]);
const push = vi.fn();
const openLoginModal = vi.fn();
vi.stubGlobal('useLoginModal', () => ({ openLoginModal }));
const listMedia = vi.fn();

vi.stubGlobal('useI18n', () => ({
  t: (k: string, params?: Record<string, unknown>) => (params ? `${k}:${Object.values(params).join(',')}` : k),
  locale: ref('en'),
}));
vi.stubGlobal('useFormat', () => ({ formatNumber: (n: number) => String(n) }));
vi.stubGlobal('useRoute', () => route);
vi.stubGlobal('useRouter', () => ({ push }));
vi.stubGlobal('useLocalePath', () => (p: unknown) => (typeof p === 'string' ? p : JSON.stringify(p)));
vi.stubGlobal('useRequestURL', () => new URL('https://nadeshiko.test/media'));
vi.stubGlobal('useSeoMeta', vi.fn());
vi.stubGlobal('useSchemaOrg', vi.fn());
vi.stubGlobal('defineWebPage', (v: unknown) => v);
vi.stubGlobal('defineBreadcrumb', (v: unknown) => v);
vi.stubGlobal('defineItemList', (v: unknown) => v);
vi.stubGlobal('useQuerySync', () => ({ setQuery: vi.fn() }));
vi.stubGlobal('usePostHog', () => ({ capture: vi.fn() }));
const trackerConnected = ref(false);
vi.stubGlobal('useTrackerSync', () => ({ isConnected: trackerConnected, load: vi.fn() }));
// The directly imported userStore uses real Pinia defaults; global stubs cannot replace it.
vi.stubGlobal('useMediaName', () => ({
  mediaName: (m: Record<string, string>) => m.nameEn ?? '',
  secondaryMediaNames: () => '',
  language: ref('ENGLISH'),
}));
vi.stubGlobal('useNadeshikoSdk', () => ({ listMedia }));
vi.stubGlobal('useMediaDisplayName', () => ({
  displayMediaName: (m: Record<string, string>) => m.nameEn ?? '',
  secondaryMediaNames: () => '',
}));
vi.stubGlobal('useHiddenMedia', () => ({
  hiddenMediaIds,
  isMediaHidden: (id: string) => hiddenMediaIds.value.includes(id),
}));
vi.stubGlobal('useHiddenCategories', () => ({
  hasHiddenCategories,
  isCategoryHidden: (c: string) => hiddenCategoryNames.value.includes(c),
  hiddenCategories: hiddenCategoryNames,
}));
vi.stubGlobal('useAsyncData', async (_k: string, handler: () => Promise<unknown>) => {
  const data = ref<unknown>(null);
  const pending = ref(false);
  const refresh = async () => {
    data.value = await handler();
  };
  await refresh();
  return { data, pending, refresh, error: ref(null) };
});

import { useCursorPagination } from '~/composables/useCursorPagination';
// The real one: its stale handling is part of what the page leans on.
vi.stubGlobal('useCursorPagination', useCursorPagination);

import { userStore } from '@/stores/auth';
import { useVocabulary, type VocabularyOverview } from '~/composables/useVocabulary';
import MediaCard from '~/components/media/MediaCard.vue';
import MediaSentenceBreakdown from '~/components/media/MediaSentenceBreakdown.vue';
import MediaIndex from './index.vue';
import MediaOverview from './[slug]/index.vue';

function title(publicId: string, over: Record<string, unknown> = {}) {
  return {
    publicId,
    nameEn: publicId,
    nameJa: '',
    nameRomaji: '',
    slug: publicId,
    category: 'ANIME',
    airingFormat: 'TV',
    episodeCount: 12,
    ...over,
  };
}

const mounted: { unmount: () => void }[] = [];

async function render(titles: unknown[] = [title('a'), title('b')], cursor: string | null = null, overview = false) {
  listMedia.mockResolvedValue({ media: titles, pagination: { hasMore: cursor !== null, cursor } });
  const Host = defineComponent({
    components: { MediaIndex, MediaCard, MediaSentenceBreakdown },
    setup: () => ({ item: titles[0] }),
    template: overview
      ? '<MediaCard :media-info="item" overview /><MediaSentenceBreakdown :media="item" />'
      : '<Suspense><MediaIndex /></Suspense>',
  });
  const wrapper = mount(Host, {
    global: {
      mocks: { $t: (k: string) => k },
      stubs: {
        NuxtLink: {
          props: ['to'],
          template: '<a :data-to="typeof to === \'string\' ? to : JSON.stringify(to)"><slot /></a>',
        },
        NuxtImg: true,
        UiBaseIcon: true,
        MediaCountLabel: true,
        // Stub MediaCover: list rendering otherwise reaches composables absent from this harness.
        MediaCover: true,
        MediaTrackerStatus: true,
        MediaNextEpisode: true,
        CommonBaseModal: true,
      },
    },
  });
  mounted.push(wrapper);
  await flushPromises();
  return wrapper;
}

const cardTitles = (w: ReturnType<typeof mount>) => w.findAll('[data-testid="media-card-title"]').map((n) => n.text());

beforeEach(() => {
  vi.clearAllMocks();
  route.query = {};
  hiddenMediaIds.value = [];
  hasHiddenCategories.value = false;
  hiddenCategoryNames.value = [];
});

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount();
});

describe('reading the page’s state out of the URL', () => {
  test('combines catalog filters and preserves them in the next page link', async () => {
    route.query = { query: 'bocchi', category: 'ANIME', genre: 'Music', year: '2022', season: 'FALL', format: 'TV' };
    const wrapper = await render([title('bocchi')], 'next');
    expect(listMedia).toHaveBeenCalledWith(expect.objectContaining({ ...route.query, year: 2022 }));
    const next = wrapper.findAll('a').find((link) => link.text().includes('mediaBrowse.nextPage'));
    expect(JSON.parse(next!.attributes('data-to')!).query).toMatchObject({ ...route.query, cursor: 'next' });
  });

  test('removing a filter resets pagination while retaining the other filters', async () => {
    route.query = { category: 'ANIME', year: '2022', cursor: 'next' };
    const wrapper = await render();
    await wrapper
      .findAll('button')
      .find((button) => button.text() === '2022')!
      .trigger('click');
    const next = push.mock.calls.at(-1)?.[0].query;
    expect(next.category).toBe('ANIME');
    expect(next.year).toBeUndefined();
    expect(next.cursor).toBeUndefined();
  });

  test('defaults to the list', async () => {
    const wrapper = await render();

    expect(wrapper.findAll('[data-testid="media-list-item"]').length).toBeGreaterThan(0);
  });

  test('`?view=grid` switches to the grid', async () => {
    route.query = { view: 'grid' };
    const wrapper = await render();

    expect(wrapper.find('[data-testid="media-grid"]').exists()).toBe(true);
  });

  test('a view it does not recognise falls back to the list', async () => {
    route.query = { view: 'nonsense' };
    const wrapper = await render();

    expect(wrapper.findAll('[data-testid="media-list-item"]').length).toBeGreaterThan(0);
  });

  test('a search term in the URL is put back in the box', async () => {
    route.query = { query: 'bocchi' };
    const wrapper = await render();

    expect((wrapper.get('[data-testid="media-search-input"]').element as HTMLInputElement).value).toBe('bocchi');
  });

  test('a non-string query is treated as no query at all', async () => {
    // `?query=a&query=b` arrives as an array.
    route.query = { query: ['a', 'b'] };
    const wrapper = await render();

    expect((wrapper.get('[data-testid="media-search-input"]').element as HTMLInputElement).value).toBe('');
  });

  test('a category it does not know is dropped rather than sent on', async () => {
    route.query = { category: 'NOT_A_CATEGORY' };
    await render();

    expect(listMedia.mock.calls.at(-1)?.[0]?.category).toBeFalsy();
  });

  test('a category it does know is passed through', async () => {
    route.query = { category: 'ANIME' };
    await render();

    expect(listMedia.mock.calls.at(-1)?.[0]?.category).toBe('ANIME');
  });
});

describe('what a reader has hidden', () => {
  test('a hidden title is dropped from the grid', async () => {
    hiddenMediaIds.value = ['b'];
    const wrapper = await render([title('a'), title('b')]);

    expect(cardTitles(wrapper)).toEqual(['a']);
  });

  test('a hidden CATEGORY is dropped too', async () => {
    hasHiddenCategories.value = true;
    hiddenCategoryNames.value = ['YOUTUBE'];
    const wrapper = await render([title('a'), title('tube', { category: 'YOUTUBE' })]);

    expect(cardTitles(wrapper)).toEqual(['a']);
  });

  test('but asking for that category explicitly overrides the hiding', async () => {
    // Picking it from the dropdown is a request for it, and the same override
    // `?category=` gets on search. Hiding winning here would show the reader an
    // empty page for a filter they just chose.
    hasHiddenCategories.value = true;
    hiddenCategoryNames.value = ['YOUTUBE'];
    route.query = { category: 'YOUTUBE' };
    const wrapper = await render([title('tube', { category: 'YOUTUBE' })]);

    expect(cardTitles(wrapper)).toEqual(['tube']);
  });

  test('a hidden TITLE stays hidden even inside its own category', async () => {
    // The category override is about categories; it must not resurrect a title
    // the reader hid one by one.
    hiddenMediaIds.value = ['tube'];
    route.query = { category: 'YOUTUBE' };
    const wrapper = await render([title('tube', { category: 'YOUTUBE' })]);

    expect(cardTitles(wrapper)).toEqual([]);
  });

  test('nothing hidden means nothing is filtered', async () => {
    const wrapper = await render([title('a'), title('b')]);

    expect(cardTitles(wrapper)).toEqual(['a', 'b']);
  });
});

describe('my list', () => {
  afterEach(() => {
    trackerConnected.value = false;
  });

  test('keeps the category picked', async () => {
    trackerConnected.value = true;
    route.query = { category: 'ANIME' };
    vi.stubGlobal(
      '$fetch',
      vi.fn().mockResolvedValue({ media: [title('mine'), title('tube', { category: 'YOUTUBE' })] }),
    );
    const wrapper = await render([title('a')]);

    await wrapper.find('[data-testid="media-my-list-button"]').trigger('click');
    await flushPromises();

    expect(cardTitles(wrapper)).toEqual(['mine']);
  });

  test('is only offered with a linked tracker', async () => {
    const wrapper = await render([title('a')]);
    expect(wrapper.find('[data-testid="media-my-list-button"]').exists()).toBe(false);
  });

  test("shows the reader's whole list instead of the catalog page, without paging", async () => {
    trackerConnected.value = true;
    const fetchMock = vi.fn().mockResolvedValue({ media: [title('mine'), title('tube', { category: 'YOUTUBE' })] });
    vi.stubGlobal('$fetch', fetchMock);
    const wrapper = await render([title('a'), title('b')], 'CUR');

    await wrapper.find('[data-testid="media-my-list-button"]').trigger('click');
    await flushPromises();

    expect(fetchMock).toHaveBeenCalledWith('/v1/user/connections/tracker/media');
    expect(cardTitles(wrapper)).toEqual(['mine', 'tube']);
    expect(wrapper.findAll('a').some((a) => a.attributes('data-to')?.includes('CUR'))).toBe(false);
  });
});

describe('paging', () => {
  test('offers a next page only when there is a cursor', async () => {
    expect((await render([title('a')], null)).html()).not.toContain('cursor');
  });

  test('and carries the current filters into it without non-canonical view params', async () => {
    route.query = { category: 'ANIME', query: 'bo', view: 'grid' };
    const wrapper = await render([title('a')], 'CUR');

    const next = wrapper.findAll('a').find((a) => a.attributes('data-to')?.includes('CUR'));
    expect(next?.attributes('data-to')).toContain('ANIME');
    expect(next?.attributes('data-to')).toContain('bo');
    expect(next?.attributes('data-to')).not.toContain('view');
  });

  test('exposes crawlable category sub-index links', async () => {
    const wrapper = await render([title('a')], null);
    const links = wrapper.get('[data-testid="media-category-links"]').findAll('a');
    const targets = links.map((a) => a.attributes('data-to'));

    expect(targets).toContain('/media');
    expect(targets.some((t) => t?.includes('ANIME'))).toBe(true);
    expect(targets.some((t) => t?.includes('JDRAMA'))).toBe(true);
    expect(targets.some((t) => t?.includes('YOUTUBE'))).toBe(true);
    expect(targets.some((t) => t?.includes('AUDIOBOOK'))).toBe(true);
  });
});

describe('sentence breakdown card details', () => {
  test('shows rated denominator, every bucket percentage, and the 3+ new words legend row', async () => {
    const { mediaComprehension, overview } = useVocabulary();
    userStore().isLoggedIn = true;
    overview.value = {
      enabled: true,
      counts: { known: 10 },
      frequencyBootstrapRank: null,
      revision: -1,
      access: { unlimited: true },
    } as VocabularyOverview;
    mediaComprehension.value = {
      a: {
        mediaPublicId: 'a',
        knownWordPct: 15.6,
        uniqueWordPct: 19.2,
        knownSentencePct: 2,
        i1SentencePct: 13,
        i2SentencePct: 16,
        i0Count: 129,
        i1Count: 717,
        i2Count: 873,
        totalRated: 5530,
      },
    };

    try {
      const titles = [title('a', { segmentCount: 5848 })];
      const catalog = await render(titles);
      expect(catalog.find('[data-testid="media-card-breakdown"]').exists()).toBe(false);
      expect(catalog.find('[data-testid="episode-plan-plus"]').exists()).toBe(false);
      expect(catalog.get('[data-testid="media-card-coverage"]').text()).toContain('15.6%');
      const wrapper = await render(titles, null, true);
      const panel = wrapper.get('[data-testid="media-sentence-breakdown"]');
      expect(panel.element.previousElementSibling).toBe(wrapper.get('article').element);
      expect(panel.find('[data-testid="media-card-breakdown"]').exists()).toBe(true);
      expect(wrapper.find('[data-testid="episode-plan-plus"]').exists()).toBe(false);

      expect(panel.text()).toContain('episodePlan.title');
      expect(panel.get('output').text()).toContain('(129/5530)');
      for (const [level, pct] of ['2%', '13%', '16%', '69%'].entries()) {
        expect(panel.get(`[data-testid="episode-plan-level-${level}"]`).text()).toContain(pct);
      }
      const view = panel.get('[data-testid="practice-i1"]');
      expect(view.text()).toContain('episodePlan.viewI1:717');
      await view.trigger('click');
      expect(push).toHaveBeenCalledWith('/media/a/sentences');
      push.mockClear();
      await panel.get('[data-testid="episode-plan-level-3"]').trigger('click');
      expect(push).toHaveBeenCalledWith('/media/a/sentences');
      // A downgrade hides even cached figures, regardless of remaining free searches.
      overview.value.access = { unlimited: false };
      overview.value.quota = { used: 0, remaining: 10, limit: 10, resetAtUtc: '' };
      await flushPromises();
      expect(wrapper.find('[data-testid="media-card-breakdown"]').exists()).toBe(false);
      expect(panel.get('[data-testid="episode-plan-plus"]').attributes('data-to')).toBe('/plus');
      expect(panel.text()).toContain('Plus');
      expect(panel.text()).toContain('support.shared.example');
      expect(panel.find('[data-testid="practice-i1"]').exists()).toBe(false);
      expect(panel.find('output').exists()).toBe(false);
      expect(panel.find('[data-testid="episode-plan-level-0"]').exists()).toBe(false);
      expect(panel.find('[aria-hidden="true"]').exists()).toBe(true);
      expect(wrapper.get('[data-testid="media-card-coverage"]').text()).toContain('15.6%');
      expect(catalog.find('[data-testid="episode-plan-plus"]').exists()).toBe(false);
      overview.value.counts.known = 0;
      await flushPromises();
      expect(panel.text()).toContain('episodePlan.setup');
      expect(wrapper.find('[data-testid="media-card-coverage-setup"]').exists()).toBe(false);
      userStore().isLoggedIn = false;
      await flushPromises();
      expect(panel.find('[data-testid="episode-plan-login"]').exists()).toBe(true);
      expect(wrapper.find('[data-testid="media-card-breakdown"]').exists()).toBe(false);
      expect(panel.find('[data-testid="episode-plan-plus"]').exists()).toBe(true);
    } finally {
      userStore().isLoggedIn = false;
      overview.value = null;
      mediaComprehension.value = {};
    }
  });
});

describe('the episode page', () => {
  test('is linked from a series card', async () => {
    const wrapper = await render([title('death-note', { episodeCount: 37 })]);
    const links = wrapper.findAll('[data-testid^="media-card-episodes-"]');
    expect(links).toHaveLength(1);
    expect(links[0]?.element.parentElement).toBe(
      wrapper.get('[data-testid="media-overview-sentences"]').element.parentElement,
    );
    expect(wrapper.get('[data-testid="media-overview-sentences"]').attributes('data-to')).toBe(
      '/media/death-note/sentences',
    );
    // Episodes are listed on the title overview; /media/<slug>/episodes redirects there.
    expect(links[0]!.attributes('data-to')).toBe('/media/death-note');
  });

  test('is not offered for a film', async () => {
    const wrapper = await render([title('your-name', { airingFormat: 'MOVIE', episodeCount: 1 })]);
    expect(wrapper.findAll('[data-testid^="media-card-episodes-"]')).toHaveLength(0);
  });
});

describe('list card details', () => {
  test('audiobook covers get a square frame; anime keeps the poster', async () => {
    const wrapper = await render([title('book', { category: 'AUDIOBOOK' }), title('show')]);
    const covers = wrapper.findAll('[data-testid="media-card-cover"]');

    expect(covers.at(0)?.classes()).toContain('aspect-square');
    expect(covers.at(1)?.classes()).toContain('aspect-[2/3]');
  });

  test('groups volume and playback figures into two rows of three on the catalog card', async () => {
    let enter: (() => void) | undefined;
    const previous = globalThis.IntersectionObserver;
    const previousFetch = globalThis.$fetch;
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
          enter = () => callback([{ isIntersecting: true }]);
        }
        observe() {}
        disconnect() {}
      },
    );
    const fetch = vi.fn().mockResolvedValue({ episodeCount: 9, durationMs: 25080000, speed: 342, difficulty: 'hard' });
    vi.stubGlobal('$fetch', fetch);
    try {
      const wrapper = await render([
        title('book', { category: 'AUDIOBOOK', episodeCount: 9, wordCount: 28291, characterCount: 122713 }),
      ]);
      expect(fetch).not.toHaveBeenCalled();
      enter?.();
      await flushPromises();
      expect(fetch).toHaveBeenCalledWith('/api/media/summary/book');
      const summary = wrapper.get('[data-testid="media-card-info"]');
      const rows = summary.findAll('dl');
      expect(rows.map((row) => row.findAll('dt').length)).toEqual([3, 3]);
      expect(rows[0]?.text()).toContain('mediaBrowse.stats.sentences');
      expect(rows[1]?.text()).toContain('mediaEpisodes.speed');
      expect(summary.text()).toContain('animeList.chapters');
      expect(summary.text()).toContain('6 h 58 min');
      expect(summary.text()).toContain('mediaEpisodes.charsPerMinute:342');
      expect(summary.find('[data-testid="media-card-difficulty"]').exists()).toBe(false);
    } finally {
      vi.stubGlobal('IntersectionObserver', previous);
      vi.stubGlobal('$fetch', previousFetch);
    }
  });

  test('only offers to expand a synopsis that overflows two lines', async () => {
    const previous = globalThis.ResizeObserver;
    let resize: (() => void) | undefined;
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          resize = callback;
        }
        observe() {}
        disconnect() {}
      },
    );
    try {
      const wrapper = await render([title('book', { description: 'A description. '.repeat(12) })]);
      const synopsis = wrapper.get('[data-testid="media-card-synopsis"]');
      const selector = '[data-testid="media-card-read-more"]';
      expect(wrapper.find(selector).exists()).toBe(false);
      Object.defineProperties(synopsis.element, { clientHeight: { value: 40 }, scrollHeight: { value: 80 } });
      resize?.();
      await flushPromises();
      const toggle = wrapper.get(selector);
      expect(toggle.attributes('aria-controls')).toBe(synopsis.attributes('id'));
      await toggle.trigger('click');
      expect(toggle.attributes('aria-expanded')).toBe('true');
      expect(synopsis.classes()).not.toContain('line-clamp-2');
      await toggle.trigger('click');
      expect(synopsis.classes()).toContain('line-clamp-2');
    } finally {
      vi.stubGlobal('ResizeObserver', previous);
    }
  });

  test('secondary figures appear on hover, focus or tap and dismiss on Escape or blur', async () => {
    const wrapper = await render([
      title('book', { segmentCount: 10, characterCount: 210, wordCount: 50, uniqueWordCount: 30 }),
    ]);
    const words = wrapper.get('[data-testid="media-card-words"]');
    const tip = words.get('[role="tooltip"]');
    const button = words.get('button');
    expect(button.attributes('aria-describedby')).toBe(tip.attributes('id'));
    expect(tip.text()).toContain('30');
    expect(tip.element.hasAttribute('hidden')).toBe(true);
    await button.trigger('pointerenter');
    expect(tip.element.hasAttribute('hidden')).toBe(false);
    await button.trigger('pointerleave');
    expect(tip.element.hasAttribute('hidden')).toBe(true);
    await button.trigger('focus');
    expect(tip.element.hasAttribute('hidden')).toBe(false);
    await button.trigger('keydown', { key: 'Escape' });
    expect(tip.element.hasAttribute('hidden')).toBe(true);
    await button.trigger('click');
    expect(tip.element.hasAttribute('hidden')).toBe(false);
    await button.trigger('blur');
    expect(tip.element.hasAttribute('hidden')).toBe(true);
  });

  test('characters per part, named by the kind of part', async () => {
    const wrapper = await render([
      title('book', { category: 'AUDIOBOOK', episodeCount: 9, characterCount: 122713 }),
      title('film', { episodeCount: 1, characterCount: 14438 }),
    ]);
    const perPart = wrapper.findAll('[data-testid="media-card-chars-per-part"]');

    expect(perPart).toHaveLength(1);
    expect(perPart.at(0)?.text()).toBe('mediaBrowse.stats.perChapter:13600');
  });

  test('figures the title lacks are left out, not shown as a dash', async () => {
    const wrapper = await render([title('bare'), title('full', { wordCount: 3190, characterCount: 14438 })]);
    const strips = wrapper.findAll('[data-testid="media-card-info"]');

    expect(strips.at(0)?.find('[data-testid="media-card-words"]').exists()).toBe(false);
    expect(strips.at(0)?.findAll('dt')).toHaveLength(2);
    expect(strips.at(0)?.text()).not.toContain('—');
    expect(strips.at(1)?.find('[data-testid="media-card-words"]').text()).toContain('3190');
    expect(strips.at(1)?.findAll('dt')).toHaveLength(4);
  });

  test.each([false, true])('keeps public figures without vocabulary, signed in: %s', async (signedIn) => {
    const { overview } = useVocabulary();
    userStore().isLoggedIn = signedIn;
    overview.value = { enabled: true, counts: { known: 0 }, frequencyBootstrapRank: null } as VocabularyOverview;
    try {
      const wrapper = await render([
        title('book', {
          segmentCount: 100,
          wordCount: 500,
          uniqueWordCount: 123,
          characterCount: 2100,
          avgDifficulty: 2500,
        }),
      ]);
      expect(wrapper.text()).not.toContain('mediaBrowse.difficulty');
      const figures = wrapper.get('[data-testid="media-list-item"]').text();
      for (const value of ['500', '123', '2100', '21']) expect(figures).toContain(value);
      expect(wrapper.find('[data-testid="media-coverage-hook"]').exists()).toBe(true);
      expect(wrapper.find('[data-testid="media-card-breakdown"]').exists()).toBe(false);
      expect(wrapper.find('[data-testid="media-card-coverage"]').exists()).toBe(false);
    } finally {
      userStore().isLoggedIn = false;
      overview.value = null;
    }
  });

  test('signed out, offers vocabulary once in the toolbar', async () => {
    const wrapper = await render();

    expect(wrapper.findAll('[data-testid="media-coverage-hook"]')).toHaveLength(1);
    expect(wrapper.findAll('[data-testid="media-card-coverage-setup"]')).toHaveLength(0);
  });
});

test('the overview reuses the card with chapter figures and a direct link to sentences', async () => {
  route.params = { slug: 'book' };
  vi.stubGlobal('usePrepOpenSource', () => vi.fn());
  vi.stubGlobal('useHead', vi.fn());
  vi.stubGlobal('userStore', () => ({ isLoggedIn: false }));
  vi.stubGlobal('useTrackerSync', () => ({ isConnected: trackerConnected, titleStatus: () => null }));
  vi.stubGlobal('$fetch', async (url: string) => {
    if (url.includes('/episodes/'))
      return [
        { episodeNumber: 1, lengthSeconds: 1800 },
        { episodeNumber: 2, lengthSeconds: 1800 },
      ];
    if (url.includes('/episode-stats/'))
      return [
        { episode: 1, words: 40, charsPerMinute: 342, estimates: { k5000: 80 } },
        { episode: 2, words: 50, charsPerMinute: 342, estimates: { k5000: 85 } },
      ];
    return title('book', { category: 'AUDIOBOOK', segmentCount: 10, characterCount: 500, episodeCount: 2 });
  });
  const wrapper = mount(
    defineComponent({ components: { MediaOverview }, template: '<Suspense><MediaOverview /></Suspense>' }),
    {
      global: {
        mocks: { $t: (key: string) => key },
        stubs: {
          NuxtLink: { props: ['to'], template: '<a :href="to"><slot /></a>' },
          UiSelectMenu: true,
          UiBaseIcon: true,
        },
      },
    },
  );
  mounted.push(wrapper);
  await flushPromises();
  const card = wrapper.get('[data-testid="media-episodes-sheet"]');
  expect(
    card
      .get('[data-testid="media-card-info"]')
      .findAll('dl')
      .map((row) => row.findAll('dt').length),
  ).toEqual([3, 3]);
  expect(wrapper.text()).not.toContain('mediaEpisodes.difficultyLabel');
  const preview = wrapper.get('[data-testid="media-sentence-breakdown"]');
  expect(preview.element.previousElementSibling).toBe(card.element);
  const chart = wrapper.get('[data-testid="episode-coverage"]');
  expect(chart.element.previousElementSibling).toBe(preview.element);
  expect(chart.get('a').attributes('href')).toBe('/media/book/episodes/1');
  expect(preview.text()).toContain('support.shared.example');
  expect(preview.get('[data-testid="episode-plan-plus"]').attributes('href')).toBe('/plus');
  expect(preview.find('output').exists()).toBe(false);
  await preview.get('[data-testid="episode-plan-login"]').trigger('click');
  expect(openLoginModal).toHaveBeenCalledWith('episode_prep');
  expect(card.get('h1').text()).toBe('book');
  expect(card.get('[data-testid="media-card-words"]').text()).toContain('90');
  expect(card.get('[data-testid="media-card-characters"]').text()).toContain('500');
  expect(card.text()).toContain('animeList.chapters');
  expect(card.text()).toContain('1 h 0 min');
  expect(card.text()).toContain('mediaEpisodes.charsPerMinute:342');
  expect(card.text()).not.toContain('episodePrep.understand');
  expect(card.get('[data-testid="media-overview-sentences"]').attributes('href')).toBe('/media/book/sentences');
});
