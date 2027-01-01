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
const trackerState = ref<{
  connection: { provider: 'ANILIST' | 'MAL' } | null;
  canUsePatronPerks: boolean;
  customLists: string[];
  entries: Array<{ mediaPublicId: string; status: string; progress: number; customLists: string[] }>;
} | null>(null);
vi.stubGlobal('useTrackerSync', () => ({ state: trackerState, isConnected: trackerConnected, load: vi.fn() }));
// The directly imported userStore uses real Pinia defaults; global stubs cannot replace it.
const toggleFavorite = vi.fn().mockResolvedValue(true);
const toggleHideMedia = vi.fn().mockResolvedValue(true);
vi.stubGlobal('useFavoriteMedia', () => ({ isFavorite: () => false, atCap: ref(false), toggleFavorite }));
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
  toggleHideMedia,
}));
vi.stubGlobal('useHiddenCategories', () => ({
  hasHiddenCategories,
  isCategoryHidden: (c: string) => hiddenCategoryNames.value.includes(c),
  hiddenCategories: hiddenCategoryNames,
}));
// Like Nuxt's, the result is both awaitable and usable straight away, for the calls the page does not await.
vi.stubGlobal('useAsyncData', (_k: unknown, handler: () => Promise<unknown>) => {
  const data = ref<unknown>(null);
  const pending = ref(false);
  const refresh = async () => {
    data.value = await handler();
  };
  const result = { data, pending, refresh, error: ref(null) };
  return Object.assign(
    refresh().then(() => result),
    result,
  );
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
        CommonInfiniteScrollObserver: { template: '<i data-testid="list-end" @click="$emit(\'intersect\')" />' },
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
    await wrapper.get('button[aria-label="2022"]').trigger('click');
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
  test('a title hidden from sentence search stays visible in /media with a badge', async () => {
    hiddenMediaIds.value = ['b'];
    const wrapper = await render([title('a'), title('b')]);

    expect(cardTitles(wrapper)).toEqual(['a', 'b']);
    expect(wrapper.findAll('[data-testid="media-card-hidden-badge"]')).toHaveLength(1);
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

  test('a title hidden from sentence search also stays visible inside its own category', async () => {
    hiddenMediaIds.value = ['tube'];
    route.query = { category: 'YOUTUBE' };
    const wrapper = await render([title('tube', { category: 'YOUTUBE' })]);

    expect(cardTitles(wrapper)).toEqual(['tube']);
    expect(wrapper.find('[data-testid="media-card-hidden-badge"]').exists()).toBe(true);
  });

  test('nothing hidden means nothing is filtered', async () => {
    const wrapper = await render([title('a'), title('b')]);

    expect(cardTitles(wrapper)).toEqual(['a', 'b']);
  });
});

describe('my list', () => {
  afterEach(() => {
    trackerConnected.value = false;
    trackerState.value = null;
  });

  async function pickMyListOption(wrapper: ReturnType<typeof mount>, option: string) {
    await wrapper.get('[data-testid="media-more-filters-button"]').trigger('click');
    await wrapper.get('[data-testid="media-filter-field-myList"]').trigger('click');
    await wrapper.get(`[data-testid="media-filter-option-${option}"]`).trigger('click');
    await flushPromises();
  }

  test('keeps the category picked', async () => {
    trackerConnected.value = true;
    route.query = { category: 'ANIME' };
    vi.stubGlobal(
      '$fetch',
      vi.fn().mockResolvedValue({ media: [title('mine'), title('tube', { category: 'YOUTUBE' })] }),
    );
    const wrapper = await render([title('a')]);

    await pickMyListOption(wrapper, 'ALL');

    expect(cardTitles(wrapper)).toEqual(['mine']);
  });

  test('is only offered with a linked tracker', async () => {
    const wrapper = await render([title('a')]);
    await wrapper.get('[data-testid="media-more-filters-button"]').trigger('click');
    expect(wrapper.find('[data-testid="media-filter-field-myList"]').exists()).toBe(false);
  });

  test("shows the reader's whole list instead of the catalog page, without paging", async () => {
    trackerConnected.value = true;
    const fetchMock = vi.fn().mockResolvedValue({ media: [title('mine'), title('tube', { category: 'YOUTUBE' })] });
    vi.stubGlobal('$fetch', fetchMock);
    const wrapper = await render([title('a'), title('b')], 'CUR');

    await pickMyListOption(wrapper, 'ALL');

    expect(fetchMock).toHaveBeenCalledWith('/v1/user/connections/tracker/media');
    expect(cardTitles(wrapper)).toEqual(['mine', 'tube']);
    expect(wrapper.findAll('a').some((a) => a.attributes('data-to')?.includes('CUR'))).toBe(false);
  });

  test('filters by watch status and not-in-list inside the My list subcategory', async () => {
    trackerConnected.value = true;
    trackerState.value = {
      connection: { provider: 'ANILIST' },
      canUsePatronPerks: false,
      customLists: [],
      entries: [
        { mediaPublicId: 'watching-one', status: 'WATCHING', progress: 3, customLists: [] },
        { mediaPublicId: 'done-one', status: 'COMPLETED', progress: 12, customLists: [] },
      ],
    };
    vi.stubGlobal('$fetch', vi.fn().mockResolvedValue({ media: [title('watching-one'), title('done-one')] }));
    const wrapper = await render([title('watching-one'), title('done-one'), title('fresh-one')]);

    await pickMyListOption(wrapper, 'WATCHING');
    expect(cardTitles(wrapper)).toEqual(['watching-one']);

    await pickMyListOption(wrapper, 'NOT_IN_LIST');
    expect(cardTitles(wrapper)).toEqual(['fresh-one']);
  });
});

describe('by the coverage of the reader', () => {
  const CATALOG = '/v1/search/comprehension/media/catalog';
  const COVERAGE = '/v1/search/comprehension/media/coverage';
  const ALL_FIGURES = '/v1/search/comprehension/media';
  /** What the server knows about each title, to answer for the ones on the page. */
  const known: Record<string, number> = { a: 40, b: 90, c: 95, mine: 50, other: 85 };
  const pages: Record<string, unknown> = {};
  const plainFetch = globalThis.$fetch;
  const personal = vi.fn(async (url: string, options?: { body: Record<string, unknown> }) => {
    if (url === CATALOG) return pages[String(options?.body.cursor)];
    if (url === '/v1/user/connections/tracker/media') return { media: [title('mine'), title('other')] };
    const ids = (options?.body.mediaPublicIds ?? []) as string[];
    if (url === COVERAGE)
      return {
        coverage: Object.fromEntries(ids.map((id) => [id, { knownWordPct: known[id], uniqueWordPct: 5 }])),
        revision: 1,
      };
    const media = ids.map((id) => [id, { mediaPublicId: id, knownWordPct: known[id], totalRated: 10 }]);
    return { media: Object.fromEntries(media) };
  });
  const asked = () => personal.mock.calls.filter(([url]) => url === CATALOG).map(([, options]) => options?.body);

  beforeEach(() => {
    userStore().isLoggedIn = true;
    useVocabulary().overview.value = {
      enabled: true,
      counts: { known: 500 },
      frequencyBootstrapRank: null,
      access: { unlimited: false },
    } as VocabularyOverview;
    vi.stubGlobal('$fetch', personal);
    pages.undefined = { media: [title('b'), title('a')], pagination: { hasMore: true, cursor: 'NEXT' } };
    pages.NEXT = { media: [title('c'), title('a')], pagination: { hasMore: false, cursor: null } };
  });
  afterEach(() => {
    userStore().isLoggedIn = false;
    const { overview, mediaComprehension, mediaCoverage } = useVocabulary();
    overview.value = null;
    mediaComprehension.value = {};
    mediaCoverage.value = {};
    trackerConnected.value = false;
    vi.stubGlobal('$fetch', plainFetch);
  });

  test('asks the server for the order, and later pages move nothing already seen', async () => {
    route.query = { sort: 'COVERAGE', category: 'ANIME', query: 'bo' };
    const wrapper = await render();

    expect(listMedia).not.toHaveBeenCalled();
    expect(asked()).toEqual([expect.objectContaining({ sort: 'COVERAGE', category: 'ANIME', query: 'bo', take: 28 })]);
    expect(cardTitles(wrapper)).toEqual(['b', 'a']);

    await wrapper.get('[data-testid="list-end"]').trigger('click');
    await flushPromises();

    expect(asked()[1]).toMatchObject({ sort: 'COVERAGE', cursor: 'NEXT' });
    // `c` is known better than the ones above it, and `a` came twice.
    expect(cardTitles(wrapper)).toEqual(['b', 'a', 'c']);
  });

  test('asks the server for the minimum too, with the order picked, and keeps it in the address', async () => {
    route.query = { sort: 'EASIEST', minCoverage: '80' };
    const wrapper = await render();

    expect(asked()).toEqual([expect.objectContaining({ sort: 'EASIEST', minCoverage: 80 })]);
    const next = wrapper.findAll('a').find((link) => link.text().includes('mediaBrowse.nextPage'));
    expect(JSON.parse(next!.attributes('data-to')!).query).toMatchObject({ minCoverage: '80', cursor: 'NEXT' });
  });

  test('picking a minimum starts the list again', async () => {
    route.query = { cursor: 'NEXT' };
    const wrapper = await render();
    await wrapper.get('[data-testid="media-more-filters-button"]').trigger('click');
    await wrapper.get('[data-testid="media-filter-field-minCoverage"]').trigger('click');
    await wrapper.get('[data-testid="media-filter-option-90"]').trigger('click');

    const [{ query }] = push.mock.calls.at(-1) as [{ query: Record<string, unknown> }];
    expect(query.minCoverage).toBe('90');
    expect(query.cursor).toBeUndefined();
  });

  test('the bar of each title comes without reading its sentences, and with the titles when they come by it', async () => {
    for (const view of ['grid', 'list']) {
      route.query = { view };
      const wrapper = await render([title('a'), title('b')]);
      await flushPromises();
      expect(wrapper.text()).toContain('40%');
      expect(wrapper.text()).toContain('90%');
      wrapper.unmount();
    }
    expect(personal).toHaveBeenCalledWith(COVERAGE, expect.objectContaining({ body: { mediaPublicIds: ['a', 'b'] } }));
    expect(personal).not.toHaveBeenCalledWith(ALL_FIGURES, expect.anything());

    personal.mockClear();
    useVocabulary().mediaCoverage.value = {};
    route.query = { sort: 'COVERAGE' };
    pages.undefined = {
      media: [title('b')],
      coverage: { b: { knownWordPct: 90, uniqueWordPct: 5 } },
      pagination: { hasMore: false, cursor: null },
    };
    const byIt = await render();
    await flushPromises();
    expect(byIt.text()).toContain('90%');
    expect(personal).not.toHaveBeenCalledWith(COVERAGE, expect.anything());
  });

  test('a visitor gets the usual catalogue', async () => {
    userStore().isLoggedIn = false;
    route.query = { sort: 'COVERAGE', minCoverage: '80' };
    const wrapper = await render([title('a'), title('b')]);

    expect(personal).not.toHaveBeenCalledWith(CATALOG, expect.anything());
    expect(cardTitles(wrapper)).toEqual(['a', 'b']);
  });

  test('orders and filters my list here, where it is whole', async () => {
    trackerConnected.value = true;
    route.query = { sort: 'COVERAGE' };
    const wrapper = await render();
    await wrapper.get('[data-testid="media-more-filters-button"]').trigger('click');
    await wrapper.get('[data-testid="media-filter-field-myList"]').trigger('click');
    await wrapper.get('[data-testid="media-filter-option-ALL"]').trigger('click');
    await flushPromises();

    expect(cardTitles(wrapper)).toEqual(['other', 'mine']);
  });
});

describe('paging', () => {
  test('offers a next page only when there is a cursor', async () => {
    const wrapper = await render([title('a')], null);
    expect(wrapper.findAll('a').some((a) => a.attributes('data-to')?.includes('cursor'))).toBe(false);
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
      const titles = [
        title('a', { segmentCount: 5848, nameEn: 'Hinamatsuri', nameRomaji: 'HINAMATSURI', nameJa: 'ヒナまつり' }),
      ];
      const catalog = await render(titles);
      expect(catalog.find('[data-testid="media-card-breakdown"]').exists()).toBe(false);
      expect(catalog.find('[data-testid="episode-plan-plus"]').exists()).toBe(false);
      expect(catalog.get('[data-testid="media-card-coverage"]').text()).toContain('15.6%');
      const wrapper = await render(titles, null, true);
      const panel = wrapper.get('[data-testid="media-sentence-breakdown"]');
      expect(panel.find('[data-testid="media-card-coverage"]').exists()).toBe(false);
      expect(wrapper.get('article').get('[data-testid="media-card-coverage"]').text()).toContain('19.2%');
      expect(wrapper.get('article').text()).not.toContain('HINAMATSURI');
      expect(wrapper.get('article').text()).toContain('ヒナまつり');
      expect(panel.element.previousElementSibling).toBe(wrapper.get('article').element);
      expect(panel.find('[data-testid="media-card-breakdown"]').exists()).toBe(true);
      expect(wrapper.find('[data-testid="episode-plan-plus"]').exists()).toBe(false);

      expect(panel.text()).toContain('episodePlan.title');
      expect(panel.get('output').text()).toContain('2%');
      expect(panel.get('output').text()).toContain('15%');
      expect(panel.get('[data-testid="episode-plan-level-0"]').text()).toContain('(129)');
      for (const [level, pct] of ['2%', '13%', '16%', '69%'].entries()) {
        expect(panel.get(`[data-testid="episode-plan-level-${level}"]`).text()).toContain(pct);
      }
      await panel.get('[data-testid="episode-plan-level-1"]').trigger('click');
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

describe('the title details link', () => {
  test('is linked from a catalog card alongside sentences and vocabulary', async () => {
    const wrapper = await render([title('death-note', { episodeCount: 37 })]);
    const details = wrapper.get('[data-testid="media-card-details-button"]');
    const sentences = wrapper.get('[data-testid="media-overview-sentences"]');
    expect(details.element.parentElement).toBe(sentences.element.parentElement);
    expect(details.attributes('data-to')).toBe('/media/death-note');
    expect(sentences.attributes('data-to')).toBe('/media/death-note/sentences');
    expect(wrapper.find('a[data-to="/media/death-note/stats?tab=grammar"]').exists()).toBe(false);
  });

  test('is also offered for a film', async () => {
    const wrapper = await render([title('your-name', { airingFormat: 'MOVIE', episodeCount: 1 })]);
    expect(wrapper.get('[data-testid="media-card-details-button"]').attributes('data-to')).toBe('/media/your-name');
  });
});

describe('list card details', () => {
  test('audiobook covers get a square frame; anime keeps the poster', async () => {
    const wrapper = await render([title('book', { category: 'AUDIOBOOK' }), title('show')]);
    const covers = wrapper.findAll('[data-testid="media-card-cover"]');

    expect(covers.at(0)?.classes()).toContain('aspect-square');
    expect(covers.at(1)?.classes()).toContain('aspect-[2/3]');
  });

  test('renders DB and AniList figures immediately without lazy summary fetches', async () => {
    const previousFetch = globalThis.$fetch;
    const fetch = vi.fn();
    vi.stubGlobal('$fetch', fetch);
    try {
      const wrapper = await render([
        title('frieren', {
          category: 'ANIME',
          segmentCount: 5400,
          episodeCount: 28,
          wordCount: 28291,
          uniqueWordCount: 4100,
          characterCount: 122713,
          avgDifficulty: 2950,
          difficultyScore: 5.9,
          anilistScore: 91,
          anilistPopularity: 312000,
          charsPerMinute: 318,
          speechSpeed: 4,
          durationMs: 36000000,
          studio: 'Madhouse',
          genres: ['Fantasy'],
          tags: ['Elves'],
        }),
      ]);
      const card = wrapper.get('article');
      expect(card.classes()).toContain('title-sheet');
      expect(card.find('[aria-pressed]').exists()).toBe(false);
      expect(card.text()).not.toContain('★ 91%');
      expect(card.text()).not.toContain('312000');
      const speed = card.get('[data-testid="media-card-speed"]');
      expect(speed.text()).toContain('4/10');
      expect(speed.get('[role="tooltip"]').text()).toContain('318');
      const difficulty = card.get('[data-testid="media-card-difficulty"]');
      expect(difficulty.text()).toContain('5.9/10');
      expect(difficulty.get('[role="tooltip"]').text()).toContain('mediaInsights.band2');
      const summary = wrapper.get('[data-testid="media-card-info"]');
      const rows = summary.findAll('dl');
      expect(rows).toHaveLength(3);
      expect(rows[0]?.text()).toContain('mediaBrowse.stats.sentences');
      expect(rows[0]?.text()).toContain('mediaBrowse.stats.wordCount');
      expect(rows[0]?.text()).toContain('mediaBrowse.stats.uniqueWords');
      expect(rows[1]?.text()).toContain('mediaBrowse.stats.characterCount');
      expect(rows[1]?.text()).toContain('animeList.episodes');
      expect(rows[1]?.text()).toContain('28');
      expect(rows[1]?.text()).toContain('mediaBrowse.stats.avgSentence');
      expect(rows[2]?.text()).toContain('mediaEpisodes.speed');
      expect(rows[2]?.text()).toContain('mediaEpisodes.difficultyLabel');
      expect(rows[2]?.text()).toContain('10 h');
      expect(card.find('a[data-to*="Madhouse"]').exists()).toBe(true);
      expect(card.find('a[data-to*="Fantasy"]').exists()).toBe(true);
      expect(card.find('a[data-to*="Elves"]').exists()).toBe(true);
      expect(fetch).not.toHaveBeenCalledWith(expect.stringContaining('/api/media/summary/'));
    } finally {
      vi.stubGlobal('$fetch', previousFetch);
    }
  });

  test('only offers to expand a synopsis that overflows three lines', async () => {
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
      expect(synopsis.classes()).not.toContain('line-clamp-3');
      await toggle.trigger('click');
      expect(synopsis.classes()).toContain('line-clamp-3');
    } finally {
      vi.stubGlobal('ResizeObserver', previous);
    }
  });

  test('figures the title lacks are left out on the catalog card, not shown as a dash', async () => {
    const wrapper = await render([
      title('bare', { episodeCount: 0 }),
      title('full', { wordCount: 3190, characterCount: 14438 }),
    ]);
    const strips = wrapper.findAll('[data-testid="media-card-info"]');

    expect(strips.at(0)?.findAll('dt')).toHaveLength(1);
    expect(strips.at(0)?.text()).not.toContain('—');
    expect(strips.at(1)?.text()).toContain('3190');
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
      await wrapper.get('[data-testid="media-more-filters-button"]').trigger('click');
      expect(wrapper.find('[data-testid="media-coverage-hook"]').exists()).toBe(true);
      expect(wrapper.find('[data-testid="media-card-breakdown"]').exists()).toBe(false);
      expect(wrapper.find('[data-testid="media-card-coverage"]').exists()).toBe(false);
    } finally {
      userStore().isLoggedIn = false;
      overview.value = null;
    }
  });

  test('three-dots menu offers favorite and hide actions instead of stats', async () => {
    const { overview } = useVocabulary();
    userStore().isLoggedIn = true;
    overview.value = { enabled: true, counts: { known: 0 }, frequencyBootstrapRank: null } as VocabularyOverview;
    try {
      const wrapper = await render([title('frieren')]);
      const menu = wrapper.get('[data-testid="media-card-more-menu"]');
      expect(menu.text()).not.toContain('mediaInsights.stats');
      expect(menu.find('[data-testid="media-card-favorite-action"]').exists()).toBe(true);
      expect(menu.find('[data-testid="media-card-hide-action"]').exists()).toBe(true);
      await menu.get('[data-testid="media-card-favorite-action"]').trigger('click');
      expect(toggleFavorite).toHaveBeenCalledWith(expect.objectContaining({ publicId: 'frieren' }));
      await menu.get('[data-testid="media-card-hide-action"]').trigger('click');
      expect(toggleHideMedia).toHaveBeenCalledWith(expect.objectContaining({ publicId: 'frieren' }));
    } finally {
      userStore().isLoggedIn = false;
      overview.value = null;
    }
  });

  test('signed out, offers vocabulary once inside the filters panel', async () => {
    const wrapper = await render();
    await wrapper.get('[data-testid="media-more-filters-button"]').trigger('click');

    expect(wrapper.findAll('[data-testid="media-coverage-hook"]')).toHaveLength(1);
    expect(wrapper.findAll('[data-testid="media-card-coverage-setup"]')).toHaveLength(0);
  });
});

test('the overview reuses the card with chapter figures and a direct link to sentences', async () => {
  route.params = { slug: 'book' };
  vi.stubGlobal('usePrepOpenSource', () => vi.fn());
  vi.stubGlobal('useHead', vi.fn());
  vi.stubGlobal('userStore', () => ({ isLoggedIn: false }));
  vi.stubGlobal('useTrackerSync', () => ({
    state: ref(null),
    isConnected: trackerConnected,
    titleStatus: () => null,
    load: vi.fn(async () => null),
  }));
  vi.stubGlobal('$fetch', async (url: string) => {
    if (url.includes('/episodes/'))
      return [
        { episodeNumber: 1, lengthSeconds: 1800 },
        { episodeNumber: 2, lengthSeconds: 1800 },
      ];
    if (url.includes('/episode-stats/'))
      return [
        { episode: 1, words: 40, charsPerMinute: 342, estimates: { k1000: 60, k5000: 80 } },
        { episode: 2, words: 50, charsPerMinute: 342, estimates: { k1000: 65, k5000: 85 } },
      ];
    if (url.includes('/media/grammar/'))
      return {
        sentences: 10,
        uniqueKanji: 456,
        counts: [
          { slug: 'wa', count: 5 },
          { slug: 'ga', count: 3 },
        ],
      };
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
  expect(card.get('[data-testid="media-card-info"]').text()).toContain('mediaBrowse.stats.sentences');
  expect(card.findAll('dl')).toHaveLength(3);
  expect(card.text()).toContain('animeList.chapters');
  expect(card.text()).not.toContain('titleCard.grammar');
  expect(wrapper.find('[data-testid="media-grammar"]').exists()).toBe(false);
  expect(card.find('a[href="/media/book/stats?tab=vocabulary"]').exists()).toBe(true);
  expect(card.find('a[href="/media/book/stats?tab=grammar"]').exists()).toBe(false);
  const preview = wrapper.get('[data-testid="media-sentence-breakdown"]');
  const chart = wrapper.get('[data-testid="episode-coverage"]');
  expect(chart.element.previousElementSibling).toBe(preview.element);
  expect(chart.find('[data-testid="media-statistics"]').exists()).toBe(false);
  expect(wrapper.find('[data-testid="media-tab-grammar"]').exists()).toBe(true);
  expect(chart.get('a[aria-label]').attributes('href')).toBe('/media/book/episodes/1');
  expect(wrapper.find('[data-testid="media-episodes-pct"]').exists()).toBe(false);
  await wrapper.get('[data-testid="media-tab-episodes"]').trigger('click');
  expect(wrapper.get('[data-testid="media-episodes-pct"]').text()).toBe('60%');
  await wrapper.get('[data-testid="media-tab-overview"]').trigger('click');
  expect(wrapper.get('[data-testid="episode-coverage"]').find('[data-testid="coverage-legend"]').exists()).toBe(false);
  expect(wrapper.get('[data-testid="episode-coverage"]').find('[data-testid="chart-settings"]').exists()).toBe(false);
  const previewAfter = wrapper.get('[data-testid="media-sentence-breakdown"]');
  expect(previewAfter.text()).toContain('support.shared.example');
  expect(previewAfter.get('[data-testid="episode-plan-plus"]').attributes('href')).toBe('/plus');
  expect(previewAfter.find('output').exists()).toBe(false);
  await previewAfter.get('[data-testid="episode-plan-login"]').trigger('click');
  expect(openLoginModal).toHaveBeenCalledWith('episode_prep');
  expect(card.get('h1').text()).toBe('book');
  expect(card.find('[data-testid="media-card-words"]').exists()).toBe(false);
  expect(card.find('[data-testid="media-card-characters"]').exists()).toBe(false);
  expect(card.text()).not.toContain('mediaEpisodes.charsPerMinute:342');
  expect(card.text()).not.toContain('episodePrep.understand');
  expect(card.get('[data-testid="media-overview-sentences"]').attributes('href')).toBe('/media/book/sentences');
});

test("the overview draws the reader's tracker progress and grammar counts before the full tracker list loads", async () => {
  route.params = { slug: 'frieren' };
  vi.stubGlobal('usePrepOpenSource', () => vi.fn());
  vi.stubGlobal('useHead', vi.fn());
  vi.stubGlobal('userStore', () => ({ isLoggedIn: true, userId: 7 }));
  const trackerState = {
    configuredProviders: ['anilist'],
    canUsePatronPerks: false,
    connection: { effectiveSettings: { spoilerGuardEnabled: false, hidePlanToWatch: false } },
    coverage: null,
    customLists: [],
    customListCount: 0,
    entries: [{ mediaPublicId: 'frieren', status: 'WATCHING', progress: 1 }],
    missingAnime: [],
  };
  // The full list stays unloaded: the page must draw from the per-title status it asked for during setup.
  const load = vi.fn(async () => trackerState);
  vi.stubGlobal('useTrackerSync', () => ({
    state: ref(null),
    isConnected: trackerConnected,
    titleStatus: () => null,
    load,
  }));
  const grammarUrls: string[] = [];
  vi.stubGlobal('$fetch', async (url: string) => {
    if (url.includes('/episodes/'))
      return [
        { episodeNumber: 1, lengthSeconds: 1500 },
        { episodeNumber: 2, lengthSeconds: 1500 },
      ];
    if (url.includes('/episode-stats/')) return [];
    if (url.includes('/media/grammar/')) {
      grammarUrls.push(url);
      return {
        sentences: 10,
        counts: [
          { slug: 'wa', count: 5 },
          { slug: 'ga', count: 3 },
          { slug: 'no', count: 0 },
        ],
      };
    }
    if (url.includes('/v1/user/vocabulary')) return null;
    return title('frieren', { segmentCount: 10, episodeCount: 2 });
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
  expect(wrapper.get('[data-testid="media-tab-grammar"]').text()).toContain('2');
  await wrapper.get('[data-testid="media-tab-episodes"]').trigger('click');
  const rows = wrapper.findAll('[data-testid="media-episodes-row"]');
  expect(rows[1]?.find('[data-testid="media-episodes-next"]').exists()).toBe(true);
  expect(rows[0]?.find('[data-testid="media-episodes-next"]').exists()).toBe(false);
  expect(grammarUrls).toEqual(['/api/media/grammar/frieren']);
});
