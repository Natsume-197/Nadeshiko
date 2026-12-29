// @vitest-environment happy-dom
import { mount, flushPromises } from '@vue/test-utils';
import { describe, test, expect, beforeEach, afterEach, vi } from 'vitest';
import { reactive, ref } from 'vue';

/** Hidden-title/category filtering must affect cards and sidebar stats consistently. revealHidden lifts both;
 * an explicitly selected category survives the hidden list.
 */
vi.mock('~/stores/player', () => ({ usePlayerStore: () => ({ hidePlayer: vi.fn() }) }));
vi.mock('~/utils/apiError', () => ({ handleApiError: vi.fn(), apiErrorStatus: () => null }));
vi.mock('~/utils/reportError', () => ({ reportError: vi.fn() }));

const route = reactive({ path: '/search/word', params: { query: 'word' }, query: {} as Record<string, unknown> });
const hiddenMediaIds = ref<string[]>([]);
const hiddenCategories = ref<string[]>([]);
const fetchSentences = vi.fn();
const fetchStats = vi.fn();
const navigateTo = vi.fn();

vi.stubGlobal('useI18n', () => ({ t: (k: string) => k, locale: ref('en') }));
vi.stubGlobal('useRoute', () => route);
vi.stubGlobal('navigateTo', navigateTo);
vi.stubGlobal('useRouter', () => ({ push: vi.fn(), replace: vi.fn() }));
vi.stubGlobal('useLocalePath', () => (p: unknown) => (typeof p === 'string' ? p : JSON.stringify(p)));
const setQuery = vi.fn();
vi.stubGlobal('useQuerySync', () => ({ setQuery }));
const capture = vi.fn();
vi.stubGlobal('usePostHog', () => ({ capture }));
vi.stubGlobal('useFormat', () => ({ formatNumber: (value: number) => value.toLocaleString('en') }));
vi.stubGlobal('useNadeshikoSdk', () => ({}));
vi.stubGlobal('useEventListener', vi.fn());
vi.stubGlobal('onBeforeRouteUpdate', vi.fn());
vi.stubGlobal('onBeforeRouteLeave', vi.fn());
vi.stubGlobal('useContentRating', () => ({
  shouldBlur: () => false,
  isRestricted: () => false,
  contentRating: ref(['SAFE']),
  preferences: ref({}),
}));
vi.stubGlobal('useMediaName', () => ({
  mediaName: (m: Record<string, string>) => m.nameEn ?? '',
  language: ref('ENGLISH'),
}));
vi.stubGlobal('useTranslationVisibility', () => ({
  englishMode: ref('visible'),
  spanishMode: ref('visible'),
  includedLanguages: ref(['EN', 'ES']),
  setEnglishMode: vi.fn(),
  setSpanishMode: vi.fn(),
}));
vi.stubGlobal('useDefaultSearchCategory', () => ({
  storedDefault: ref('all'),
  defaultCategorySlug: ref('all'),
  isDefaultCategoryHidden: ref(false),
}));
vi.stubGlobal('useHiddenMedia', () => ({
  hiddenMediaIds,
  hiddenMediaExcludeFilter: ref([]),
  isMediaHidden: (id: string) => hiddenMediaIds.value.includes(id),
  toggleHideMedia: vi.fn(),
}));
vi.stubGlobal('useHiddenCategories', () => ({
  hiddenCategories,
  hasHiddenCategories: ref(false),
  isCategoryHidden: (c: string) => hiddenCategories.value.includes(c),
}));
vi.stubGlobal('useSearchFetch', () => ({
  fetchSentences,
  fetchStats,
  cancelSentences: vi.fn(),
  cancelStats: vi.fn(),
}));
const remember = vi.fn();
vi.stubGlobal('useSearchRecents', () => ({
  recents: ref([]),
  loading: ref(false),
  clearing: ref(false),
  isRecording: ref(false),
  load: vi.fn(),
  remember,
  forget: vi.fn(),
  clear: vi.fn(),
  narrow: vi.fn(),
}));
const consumeFilterUsage = vi.fn(() => ({}));
vi.stubGlobal('useSearchFilterUsage', () => ({ record: vi.fn(), consume: consumeFilterUsage }));
vi.stubGlobal('useGrammarAccess', () => ({ outcomeFor: () => null, record: vi.fn(), gateFor: () => null }));
vi.stubGlobal('useSearchGrammarCatalog', () => ({
  points: ref([]),
  loaded: ref(true),
  loading: ref(false),
  failed: ref(false),
  bySlug: ref(new Map()),
  byName: ref(new Map()),
  find: () => undefined,
  toSearchSlug: (value: string) => value,
  toUrlName: (value: string) => value,
  labelFor: (value: string) => value,
  load: vi.fn(),
}));
vi.stubGlobal('useSignupNudge', () => ({
  nudgeAfterDownload: vi.fn(),
  nudgeAfterAnkiMenu: vi.fn(),
  nudgeAfterSearch: vi.fn(),
  recordSearch: vi.fn(),
}));

import { getStringQueryValue } from '~/utils/routes';
// Auto-imported route helpers, real rather than faked.
vi.stubGlobal('getStringQueryValue', getStringQueryValue);
// Read only by the signed-in reader's i+N badge counts.
vi.stubGlobal('buildSentenceFilters', () => ({}));

import { userStore } from '~/stores/auth';
import SearchContainer from './SearchContainer.vue';

const mediaRow = (id: string, over: Record<string, unknown> = {}) => ({
  mediaPublicId: id,
  nameEn: id,
  nameJa: '',
  nameRomaji: '',
  matchCount: 5,
  category: 'ANIME',
  airingFormat: 'TV',
  episodeHits: [],
  ...over,
});

const categoryRow = (category: string, count: number) => ({ category, count });

const mounted: { unmount: () => void }[] = [];

/** Renders the sidebar's filter list, which is where `searchData.media` shows. */
const FilterStub = {
  props: ['searchData', 'loading'],
  template: `<div :data-loading="loading ? 'true' : 'false'"><slot name="before" /><span v-for="m in (searchData?.media ?? [])" :key="m.mediaPublicId"
    class="fm">{{ m.mediaPublicId }}</span>
    <span v-for="c in (searchData?.categories ?? [])" :key="c.category" class="fc">{{ c.category }}:{{ c.count }}</span></div>`,
};

function render({
  sentenceData = { results: [], pagination: { cursor: null, hasMore: false } },
  statsData = { media: [], categories: [] },
  ...props
}: Record<string, unknown> = {}) {
  const wrapper = mount(SearchContainer, {
    props: {
      initialSentenceOutcome: { status: 'ok', data: sentenceData },
      initialStatsOutcome: { status: 'ok', data: statsData },
      ...props,
    } as never,
    global: {
      mocks: { $t: (k: string) => k },
      stubs: {
        SearchSegmentFilterContent: FilterStub,
        SearchSegmentSidebar: FilterStub,
        SearchSegmentContainer: {
          name: 'SearchSegmentContainer',
          props: ['searchData', 'isLoading', 'failure'],
          template:
            '<div data-testid="search-results">{{ searchData.results.length }}<template v-if="!searchData.results.length"><slot name="empty-actions" /></template></div>',
        },
        SearchSegmentFilterSortContent: true,
        SearchResultControls: true,
        SearchGrammarFilterNotice: true,
        SearchHiddenResultsNotice: {
          props: ['count', 'revealed'],
          emits: ['reveal', 'restore'],
          template: `<div data-testid="hidden-notice">{{ count }}
            <button data-act="reveal" @click="$emit('reveal')">r</button>
            <button data-act="restore" @click="$emit('restore')">x</button></div>`,
        },
        SearchContainsMatchNotice: {
          props: ['query', 'active'],
          emits: ['toggle'],
          template: `<div data-testid="contains-notice" :data-active="String(active)">{{ query }}
            <button data-act="toggle" @click="$emit('toggle')">t</button></div>`,
        },
        CommonInfiniteScrollObserver: true,
        SearchWordWatchButton: true,
        SearchEmptySuggestions: {
          props: ['query', 'alternates'],
          template: '<div data-testid="empty-suggestions">{{ query }}|{{ alternates.join(",") }}</div>',
        },
        CommonTabsContainer: { template: '<div><slot /></div>' },
        CommonTabsHeader: { template: '<div><slot /></div>' },
        CommonTabsItem: { template: '<div><slot /></div>' },
        UiBaseIcon: true,
        UiButtonPrimaryAction: { props: ['disabled'], template: '<button :disabled="disabled"><slot /></button>' },
        NuxtLink: { props: ['to'], template: '<a><slot /></a>' },
      },
    },
  });
  mounted.push(wrapper);
  return wrapper;
}

/** The media ids the sidebar was handed. */
const sidebarMedia = (w: ReturnType<typeof render>) => [...new Set(w.findAll('.fm').map((n) => n.text()))];
/** The category buckets the sidebar was handed, as `NAME:count`. */
const sidebarCategories = (w: ReturnType<typeof render>) => [...new Set(w.findAll('.fc').map((n) => n.text()))];

beforeEach(() => {
  vi.clearAllMocks();
  hiddenMediaIds.value = [];
  hiddenCategories.value = [];
  route.query = {};
  route.path = '/search/word';
  route.params = { query: 'word' };
  fetchSentences.mockResolvedValue({
    status: 'ok',
    data: { results: [], pagination: { cursor: null, hasMore: false } },
  });
  fetchStats.mockResolvedValue({ status: 'ok', data: { media: [], categories: [] } });
});

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount();
});

describe('the search-inside-words notice', () => {
  const searchFor = (word: string) => {
    route.path = `/search/${word}`;
    route.params = { query: word };
  };
  const results = (n: number) => ({
    results: Array.from({ length: Math.min(n, 3) }, (_, i) => ({ segment: { publicId: `s${i}` } })),
    pagination: { cursor: null, hasMore: n > 3, estimatedTotalHits: n },
  });

  test('suggests nothing when a word search comes back short', async () => {
    searchFor('糊');
    const wrapper = render({ sentenceData: results(0) });
    await flushPromises();

    expect(wrapper.find('[data-testid="contains-notice"]').exists()).toBe(false);
  });

  test('says the mode is on and leads back to whole words', async () => {
    searchFor('糊');
    route.query = { match: 'contains' };
    const wrapper = render({ sentenceData: results(40) });
    await flushPromises();

    const notice = wrapper.get('[data-testid="contains-notice"]');
    expect(notice.attributes('data-active')).toBe('true');
    await notice.get('[data-act="toggle"]').trigger('click');
    expect(setQuery).toHaveBeenCalledWith({ match: null }, { scroll: true });
  });
});

describe('an empty search (task 65)', () => {
  const inTitle = (query: Record<string, unknown>) => {
    route.path = '/search/冴える';
    route.params = { query: '冴える' };
    route.query = query;
  };

  test('offers the other titles when the word is not in the selected one', async () => {
    inTitle({ media: 'm-frieren' });
    const wrapper = render({
      statsData: { media: [mediaRow('m-other', { matchCount: 28 })], categories: [categoryRow('ANIME', 28)] },
    });
    await flushPromises();

    const button = wrapper.get('[data-testid="search-empty-scope-fallback"]');
    expect(button.text()).toBe('searchContainer.emptyFallback.otherTitles');
    await button.trigger('click');
    expect(setQuery).toHaveBeenCalledWith({ media: null, episode: null, category: null });
    expect(capture).toHaveBeenCalledWith('search_empty_fallback_clicked', {
      query: '冴える',
      kind: 'media',
      media_id: 'm-frieren',
      results_count: 28,
    });
  });

  test('offers the other episodes first when the title has the word', async () => {
    inTitle({ media: 'm-frieren', episode: '3' });
    const wrapper = render({
      statsData: { media: [mediaRow('m-frieren', { matchCount: 4 })], categories: [categoryRow('ANIME', 30)] },
    });
    await flushPromises();

    const button = wrapper.get('[data-testid="search-empty-scope-fallback"]');
    expect(button.text()).toBe('searchContainer.emptyFallback.otherEpisodes');
    await button.trigger('click');
    expect(setQuery).toHaveBeenCalledWith({ episode: null });
  });

  test('offers nothing when the word has no sentences anywhere', async () => {
    inTitle({ media: 'm-frieren' });
    const wrapper = render();
    await flushPromises();
    expect(wrapper.find('[data-testid="search-empty-scope-fallback"]').exists()).toBe(false);
  });

  test('hands the other spellings to the suggestions on an unscoped search', async () => {
    inTitle({});
    const wrapper = render({ emptyAlternates: ['冴える', 'さえる'] });
    await flushPromises();
    expect(wrapper.get('[data-testid="empty-suggestions"]').text()).toBe('冴える|冴える,さえる');
    expect(wrapper.find('[data-testid="search-empty-scope-fallback"]').exists()).toBe(false);
  });

  test('suggests nothing inside a title', async () => {
    inTitle({ media: 'm-frieren' });
    const wrapper = render();
    await flushPromises();
    expect(wrapper.find('[data-testid="empty-suggestions"]').exists()).toBe(false);
  });
});

describe('a malformed search route parameter', () => {
  test('does not throw while the container reads it', () => {
    route.path = '/search/%E8%AD';
    route.params = { query: '%E8%AD' };

    expect(() => render()).not.toThrow();
  });
});

describe('the media list the sidebar is built from', () => {
  test('carries every title when the reader hides nothing', async () => {
    const wrapper = render({ statsData: { media: [mediaRow('a'), mediaRow('b')], categories: [] } });
    await flushPromises();

    expect(sidebarMedia(wrapper)).toEqual(['a', 'b']);
  });

  test('drops a hidden title before the sidebar ever sees it', async () => {
    hiddenMediaIds.value = ['b'];
    const wrapper = render({ statsData: { media: [mediaRow('a'), mediaRow('b')], categories: [] } });
    await flushPromises();

    expect(sidebarMedia(wrapper)).toEqual(['a']);
  });

  // NOT covered here: lifting the filters through the notice. `revealHidden` is
  // reached by pressing a control that only renders inside the results area,
  // which needs far more of the page stood up than these assertions do -- and a
  // test that reached past the UI to set the flag would be asserting against my
  // own harness rather than against anything a reader can do. The e2e suite
  // drives that path in a real browser; what is pinned here is the composition
  // the flag feeds into.
});

describe('the category tabs', () => {
  test('keeps every bucket the server sent when nothing is hidden', async () => {
    const wrapper = render({
      statsData: { media: [], categories: [categoryRow('ANIME', 10), categoryRow('YOUTUBE', 4)] },
    });
    await flushPromises();

    expect(sidebarCategories(wrapper)).toEqual(['ANIME:10', 'YOUTUBE:4']);
  });

  test('drops a hidden category’s tab entirely', async () => {
    hiddenCategories.value = ['YOUTUBE'];
    const wrapper = render({
      statsData: { media: [], categories: [categoryRow('ANIME', 10), categoryRow('YOUTUBE', 4)] },
    });
    await flushPromises();

    expect(sidebarCategories(wrapper)).toEqual(['ANIME:10']);
  });

  test('but KEEPS the one the reader is currently looking at', async () => {
    // `?category=` overrides the hidden list, and a selected tab that renders
    // nowhere is worse than a tab they chose to open.
    hiddenCategories.value = ['YOUTUBE'];
    route.query = { category: 'youtube' };
    const wrapper = render({
      statsData: { media: [], categories: [categoryRow('ANIME', 10), categoryRow('YOUTUBE', 4)] },
    });
    await flushPromises();

    expect(sidebarCategories(wrapper)).toContain('YOUTUBE:4');
  });

  test('a hidden TITLE is discounted from its category’s count, not just the list', async () => {
    // The server aggregates before the reader's list is applied, so leaving the
    // count alone advertises results the page will not show.
    hiddenMediaIds.value = ['b'];
    const wrapper = render({
      statsData: {
        media: [mediaRow('a', { matchCount: 6 }), mediaRow('b', { matchCount: 4 })],
        categories: [categoryRow('ANIME', 10)],
      },
    });
    await flushPromises();

    expect(sidebarCategories(wrapper)).toEqual(['ANIME:6']);
  });
});

describe('safe search error rendering', () => {
  test('renders a primed request error without retrying it during hydration', async () => {
    const wrapper = render({ initialSentenceOutcome: { status: 'error', failure: { kind: 'invalid-request' } } });
    await flushPromises();
    expect(wrapper.findComponent({ name: 'SearchSegmentContainer' }).props('failure')).toEqual({
      kind: 'invalid-request',
    });
    expect(wrapper.find('button').exists()).toBe(false);
    expect(fetchSentences).not.toHaveBeenCalled();
    expect(fetchStats).not.toHaveBeenCalled();
  });

  test('offers a retry for a primed server failure, not an automatic second request', async () => {
    const wrapper = render({ initialSentenceOutcome: { status: 'error', failure: { kind: 'unavailable' } } });
    await flushPromises();
    expect(fetchSentences).not.toHaveBeenCalled();
    await wrapper.get('[data-testid="search-results"] button').trigger('click');
    await flushPromises();
    expect(fetchSentences).toHaveBeenCalledTimes(1);
    expect(wrapper.find('[data-testid="search-failure-notice"]').exists()).toBe(false);
  });

  test('shows a stats-only failure for a nonempty query instead of an All 0 badge', async () => {
    const wrapper = render({
      sentenceData: { results: [{ media: {}, segment: {} }], pagination: { hasMore: false } },
      initialStatsOutcome: { status: 'error', failure: { kind: 'unavailable' } },
    });
    await flushPromises();
    expect(wrapper.get('[data-testid="search-stats-error"]').text()).toContain('searchErrors.unavailable.message');
    expect(wrapper.find('[data-testid="search-category-tab-all"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="search-results"]').text()).toBe('1');
    expect(fetchStats).not.toHaveBeenCalled();
  });

  test('fetches intentionally unprimed stats rather than treating them as a failure', async () => {
    const wrapper = render({ initialStatsOutcome: null });
    await flushPromises();
    expect(fetchStats).toHaveBeenCalledTimes(1);
    expect(wrapper.find('[data-testid="search-failure-notice"]').exists()).toBe(false);
  });

  test('accepts a successful refreshed outcome and clears the previous error', async () => {
    const wrapper = render({ initialSentenceOutcome: { status: 'error', failure: { kind: 'invalid-request' } } });
    await wrapper.setProps({ initialSentenceOutcome: { status: 'ok', data: { results: [] } } });
    await flushPromises();
    expect(wrapper.find('[data-testid="search-failure-notice"]').exists()).toBe(false);
    expect(fetchSentences).not.toHaveBeenCalled();
  });

  test.each([null, 'c1'])(
    'paginates a short initial page in collection %s when metadata allows it',
    async (collectionId) => {
      const wrapper = render({
        collectionId,
        sentenceData: { results: [{ media: {}, segment: {} }], pagination: { cursor: 'next', hasMore: true } },
      });
      await flushPromises();

      expect(wrapper.text()).not.toContain('searchContainer.endOfResults');
      wrapper.findComponent({ name: 'CommonInfiniteScrollObserver' }).vm.$emit('intersect');
      await flushPromises();

      expect(fetchSentences).toHaveBeenCalledWith(expect.objectContaining({ collectionId }), { cursor: 'next' });
    },
  );

  test.each([
    { cursor: 'next', hasMore: false },
    { cursor: null, hasMore: true },
  ])('does not paginate without both hasMore and a cursor: %j', async (pagination) => {
    const wrapper = render({ sentenceData: { results: [{ media: {}, segment: {} }], pagination } });
    await flushPromises();

    expect(wrapper.findComponent({ name: 'CommonInfiniteScrollObserver' }).exists()).toBe(false);
    expect(wrapper.text()).toContain('searchContainer.endOfResults');
    expect(fetchSentences).not.toHaveBeenCalled();
  });

  test('never draws a sentence already on screen a second time', async () => {
    const card = (publicId: string) => ({ media: {}, segment: { publicId } });
    const wrapper = render({
      sentenceData: { results: [card('a'), card('b')], pagination: { cursor: 'next', hasMore: true } },
    });
    fetchSentences.mockResolvedValueOnce({
      status: 'ok',
      data: { results: [card('b'), card('c')], pagination: { hasMore: false, cursor: null } },
    });

    wrapper.findComponent({ name: 'CommonInfiniteScrollObserver' }).vm.$emit('intersect');
    await flushPromises();

    expect(wrapper.get('[data-testid="search-results"]').text()).toBe('3');
  });

  test('keeps previously loaded cards when pagination fails', async () => {
    const results = Array.from({ length: 30 }, () => ({ media: {}, segment: {} }));
    const wrapper = render({ sentenceData: { results, pagination: { cursor: 'next', hasMore: true } } });
    fetchSentences.mockResolvedValueOnce({ status: 'error', failure: { kind: 'unavailable' } });
    wrapper.findComponent({ name: 'CommonInfiniteScrollObserver' }).vm.$emit('intersect');
    await flushPromises();
    expect(wrapper.get('[data-testid="search-results"]').text()).toBe('30');
    expect(wrapper.get('[data-testid="search-failure-notice"]').text()).toContain('searchErrors.unavailable.message');
    expect(fetchSentences).toHaveBeenCalledWith(expect.anything(), { cursor: 'next' });

    fetchSentences.mockResolvedValueOnce({
      status: 'ok',
      data: { results: [{ media: {}, segment: {} }], pagination: { hasMore: false, cursor: null } },
    });
    await wrapper.get('.text-center button').trigger('click');
    await flushPromises();
    expect(fetchSentences).toHaveBeenLastCalledWith(expect.anything(), { cursor: 'next' });
    expect(wrapper.get('[data-testid="search-results"]').text()).toBe('31');
    expect(wrapper.find('[data-testid="search-failure-notice"]').exists()).toBe(false);
  });
});

describe('reusing the existing result view', () => {
  test.each(['invalid-request', 'rate-limited', 'quota-exceeded', 'not-found', 'unavailable'])(
    'passes the %s failure to the existing SegmentContainer',
    async (kind) => {
      const wrapper = render({ initialSentenceOutcome: { status: 'error', failure: { kind } } });
      await flushPromises();
      expect(wrapper.findComponent({ name: 'SearchSegmentContainer' }).props('failure')).toEqual({ kind });
      // The parent no longer renders a competing image or separate error view.
      expect(wrapper.find('img[src="/assets/no-results.gif"]').exists()).toBe(false);
      expect(fetchSentences).not.toHaveBeenCalled();
    },
  );

  test('preserves the failure while the existing retry control is loading', async () => {
    const wrapper = render({ initialSentenceOutcome: { status: 'error', failure: { kind: 'unavailable' } } });
    let finish!: (value: unknown) => void;
    fetchSentences.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    await wrapper.get('[data-testid="search-results"] button').trigger('click');
    expect(wrapper.findComponent({ name: 'SearchSegmentContainer' }).props('failure')).toEqual({ kind: 'unavailable' });
    expect(wrapper.get('[data-testid="search-results"] button').attributes('disabled')).toBeDefined();
    expect(wrapper.get('[data-testid="search-results"] button').text()).toContain('searchContainer.retrying');
    finish({ status: 'ok', data: { results: [], pagination: { hasMore: false } } });
    await flushPromises();
    expect(wrapper.findComponent({ name: 'SearchSegmentContainer' }).props('failure')).toBeNull();
  });
});

describe('the vocabulary profile arriving after the first render', () => {
  test('reloads the first page over the sentences on screen, without clearing them', async () => {
    const rows = {
      results: [{ segment: { publicId: 'a' } }, { segment: { publicId: 'b' } }],
      pagination: { cursor: null, hasMore: false },
    };
    const wrapper = render({ sentenceData: rows });
    await flushPromises();
    expect(fetchSentences).not.toHaveBeenCalled();

    let finish!: (value: unknown) => void;
    fetchSentences.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    useState('vocab-overview').value = {
      enabled: true,
      revision: 1,
      frequencyBootstrapRank: 2000,
      counts: { known: 2000, learning: 0, new: 0, ignored: 0 },
    };
    userStore().isLoggedIn = true;
    await flushPromises();

    expect(fetchSentences).toHaveBeenCalledTimes(1);
    // The list stays while the annotated page is on its way: no skeleton in between.
    expect(wrapper.get('[data-testid="search-results"]').text()).toBe('2');
    finish({ status: 'ok', data: rows });
    await flushPromises();
    expect(wrapper.get('[data-testid="search-results"]').text()).toBe('2');
  });
});

describe('the anime tracker', () => {
  const rows = {
    results: [{ segment: { publicId: 'a' } }, { segment: { publicId: 'b' } }],
    pagination: { cursor: null, hasMore: false },
  };
  const trackerState = () => useState<unknown>('tracker-sync-state', () => null);
  /** Set once the browser has the tracker and its own stored choices. */
  const trackerReady = () => useState<boolean>('tracker-sync-ready', () => false);
  const watching = (progress: number) => ({
    connection: { effectiveSettings: { spoilerGuardEnabled: true, hidePlanToWatch: true } },
    customLists: [],
    entries: [{ mediaPublicId: 'm9', status: 'WATCHING', progress, title: 'm9', customLists: [] }],
  });
  const shownCount = (wrapper: ReturnType<typeof render>) => wrapper.get('[data-testid="search-results"]').text();

  /** Leaves the next search unanswered, and hands back the way to answer it. */
  const holdNextSearch = () => {
    let finish!: (value: unknown) => void;
    fetchSentences.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    return () => finish({ status: 'ok', data: rows });
  };

  beforeEach(() => {
    trackerState().value = null;
    trackerReady().value = false;
    userStore().isLoggedIn = true;
  });

  afterEach(() => {
    trackerState().value = null;
    trackerReady().value = false;
    userStore().isLoggedIn = false;
  });

  test('arriving after the first render reloads the list without clearing it', async () => {
    const wrapper = render({ sentenceData: rows });
    await flushPromises();
    expect(fetchSentences).not.toHaveBeenCalled();

    const finish = holdNextSearch();
    trackerState().value = watching(2);
    trackerReady().value = true;
    await flushPromises();

    expect(fetchSentences).toHaveBeenCalledTimes(1);
    expect(shownCount(wrapper)).toBe('2');
    finish();
    await flushPromises();
    expect(shownCount(wrapper)).toBe('2');
  });

  test('already read by the page asks for nothing again when the browser confirms it', async () => {
    trackerState().value = watching(2);
    const wrapper = render({ sentenceData: rows });
    await flushPromises();
    trackerReady().value = true;
    await flushPromises();

    expect(fetchSentences).not.toHaveBeenCalled();
    expect(shownCount(wrapper)).toBe('2');
  });

  test('changing once it is loaded starts the list over, as any other filter does', async () => {
    trackerState().value = watching(2);
    trackerReady().value = true;
    const wrapper = render({ sentenceData: rows });
    await flushPromises();

    const finish = holdNextSearch();
    trackerState().value = watching(3);
    await flushPromises();

    expect(fetchSentences).toHaveBeenCalledTimes(1);
    expect(shownCount(wrapper)).toBe('0');
    finish();
    await flushPromises();
    expect(shownCount(wrapper)).toBe('2');
  });
});

/**
 * `/sentence/<id>` shows the one sentence its page loaded. It has no word to search for, so any reload here asks for
 * the whole corpus and puts strangers where the shared sentence was, about a second after it showed.
 */
describe('a shared sentence stays on screen', () => {
  const shared = {
    results: [{ segment: { publicId: 'seg-1' } }],
    pagination: { cursor: null, hasMore: false },
  };
  const corpus = {
    results: [{ segment: { publicId: 'x' } }, { segment: { publicId: 'y' } }],
    pagination: { cursor: null, hasMore: false },
  };

  const readerState = () => ({
    vocabulary: useState<unknown>('vocab-overview', () => null),
    tracker: useState<unknown>('tracker-sync-state', () => null),
    level: useState<number | null>('smart-search-level', () => null),
    forced: useState<number>('force-search-counter', () => 0),
  });

  beforeEach(() => {
    route.path = '/en/sentence/seg-1';
    route.params = { id: 'seg-1' } as never;
    fetchSentences.mockResolvedValue({ status: 'ok', data: corpus });
    userStore().isLoggedIn = false;
    readerState().vocabulary.value = null;
    readerState().tracker.value = null;
    readerState().level.value = null;
  });

  afterEach(() => {
    userStore().isLoggedIn = false;
    readerState().vocabulary.value = null;
    readerState().tracker.value = null;
    readerState().level.value = null;
  });

  test.each<[string, () => void]>([
    [
      'the vocabulary profile arrives',
      () => {
        readerState().vocabulary.value = {
          enabled: true,
          revision: 1,
          frequencyBootstrapRank: null,
          counts: { known: 0, learning: 7, new: 0, ignored: 0 },
        };
        userStore().isLoggedIn = true;
      },
    ],
    [
      'the anime tracker arrives with a title to guard',
      () => {
        readerState().tracker.value = {
          connection: { effectiveSettings: { spoilerGuardEnabled: true, hidePlanToWatch: true } },
          customLists: [],
          entries: [{ mediaPublicId: 'm9', status: 'WATCHING', progress: 2, title: 'm9', customLists: [] }],
        };
        userStore().isLoggedIn = true;
      },
    ],
    [
      'the level filter changes',
      () => {
        readerState().level.value = 1;
      },
    ],
    [
      'a title or category is hidden',
      () => {
        readerState().forced.value += 1;
      },
    ],
  ])('when %s', async (_name, arrive) => {
    const wrapper = render({ sentenceData: shared });
    await flushPromises();
    arrive();
    await flushPromises();

    const shown = wrapper.findComponent({ name: 'SearchSegmentContainer' }).props('searchData').results;
    expect(shown.map((result: { segment: { publicId: string } }) => result.segment.publicId)).toEqual(['seg-1']);
    expect(fetchSentences).not.toHaveBeenCalled();
    expect(fetchStats).not.toHaveBeenCalled();
  });
});

describe('client-side retry outcomes', () => {
  test('restores category tabs after a successful stats retry', async () => {
    const wrapper = render({ initialStatsOutcome: { status: 'error', failure: { kind: 'unavailable' } } });
    fetchStats.mockResolvedValueOnce({ status: 'ok', data: { media: [], categories: [categoryRow('ANIME', 10)] } });
    await wrapper.get('[data-testid="search-stats-error"] button').trigger('click');
    await flushPromises();
    expect(fetchStats).toHaveBeenCalledTimes(1);
    expect(wrapper.find('[data-testid="search-stats-error"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="search-category-tab-all"]').exists()).toBe(true);
    expect(sidebarCategories(wrapper)).toEqual(['ANIME:10']);
  });

  test('redirects a forbidden sentence retry rather than treating it as a service error', async () => {
    const wrapper = render({ initialSentenceOutcome: { status: 'error', failure: { kind: 'unavailable' } } });
    fetchSentences.mockResolvedValueOnce({ status: 'forbidden' });
    await wrapper.get('[data-testid="search-results"] button').trigger('click');
    await flushPromises();
    expect(navigateTo).toHaveBeenCalledWith('/', { redirectCode: 302 });
  });

  test('redirects a forbidden stats retry rather than treating it as empty statistics', async () => {
    const wrapper = render({ initialStatsOutcome: { status: 'error', failure: { kind: 'unavailable' } } });
    fetchStats.mockResolvedValueOnce({ status: 'forbidden' });
    await wrapper.get('[data-testid="search-stats-error"] button').trigger('click');
    await flushPromises();
    expect(navigateTo).toHaveBeenCalledWith('/', { redirectCode: 302 });
  });
});

describe('route-update search ownership', () => {
  test('leaves word-path fetching to the incoming page but answers query-string changes', async () => {
    const wrapper = render({ sentenceData: { results: [{ segment: { publicId: 'initial-row' } }] } });
    await flushPromises();
    const update = vi.mocked(onBeforeRouteUpdate).mock.calls.at(-1)![0];
    const before = { ...route, params: { query: 'word' }, query: {} };
    await update({ ...before, path: '/search/next', params: { query: 'next' } } as never, before as never, vi.fn());
    expect(fetchSentences).not.toHaveBeenCalled();
    expect(fetchStats).not.toHaveBeenCalled();
    expect(wrapper.findComponent({ name: 'SearchSegmentContainer' }).props('searchData').results).toEqual([
      { segment: { publicId: 'initial-row' } },
    ]);

    fetchSentences.mockResolvedValueOnce({ status: 'ok', data: { results: [{ segment: { publicId: 'query-row' } }] } });
    fetchStats.mockResolvedValueOnce({ status: 'ok', data: { media: [mediaRow('query-title')], categories: [] } });
    const queryBefore = { ...before, path: '/search', params: { query: '' }, query: { query: 'before' } };
    await update({ ...queryBefore, query: { query: 'after' } } as never, queryBefore as never, vi.fn());
    await flushPromises();
    expect(fetchSentences).toHaveBeenCalledExactlyOnceWith(
      {
        query: 'after',
        category: 'all',
        mediaPublicId: null,
        episode: null,
        sort: null,
        randomSeed: null,
        segmentPublicId: null,
        matchMode: null,
        collectionId: null,
        contentRating: ['SAFE'],
        languages: ['EN', 'ES'],
        hiddenMediaExclude: [],
        hiddenCategories: [],
      },
      { cursor: null },
    );
    expect(sidebarMedia(wrapper)).toEqual(['query-title']);
    expect(wrapper.findComponent({ name: 'SearchSegmentContainer' }).props('searchData').results).toEqual([
      { segment: { publicId: 'query-row' } },
    ]);
  });

  test('keeps the container policies for arrays, category validation, aliases, and path media', async () => {
    const wrapper = render({ mediaPublicId: 'path-title' });
    await flushPromises();
    fetchSentences.mockResolvedValueOnce({
      status: 'ok',
      data: { results: [{ segment: { publicId: 'scoped-row' } }] },
    });
    fetchStats.mockResolvedValueOnce({ status: 'ok', data: { media: [mediaRow('path-title')], categories: [] } });
    const update = vi.mocked(onBeforeRouteUpdate).mock.calls.at(-1)![0];
    const before = { ...route, path: '/search', params: { query: '' }, query: { query: 'before' } };
    await update(
      {
        ...before,
        query: {
          query: ['first', 'second'],
          category: 'unknown',
          mediaId: ['query-title', 'ignored'],
          episodeId: ['2', '3'],
          sort: 'random',
          seed: '7',
        },
      } as never,
      before as never,
      vi.fn(),
    );
    await flushPromises();
    expect(fetchSentences).toHaveBeenCalledExactlyOnceWith(
      {
        query: '',
        category: 'all',
        mediaPublicId: 'path-title',
        episode: 2,
        sort: 'random',
        randomSeed: 7,
        segmentPublicId: null,
        matchMode: null,
        collectionId: null,
        contentRating: ['SAFE'],
        languages: ['EN', 'ES'],
        hiddenMediaExclude: [],
        hiddenCategories: [],
      },
      { cursor: null },
    );
    expect(sidebarMedia(wrapper)).toEqual(['path-title']);
    expect(wrapper.findComponent({ name: 'SearchSegmentContainer' }).props('searchData').results).toEqual([
      { segment: { publicId: 'scoped-row' } },
    ]);
  });
});

describe('what a search leaves behind', () => {
  test('its recent entry is the whole search as the bar types it, chips included', async () => {
    route.path = `/search/${encodeURIComponent('word -車')}`;
    route.params = { query: encodeURIComponent('word -車') };
    route.query = { grammar: 'te-iru', grammarExclude: 'kara' };
    render({
      sentenceData: { results: [{ segment: { publicId: 'a' } }], pagination: { cursor: null, hasMore: false } },
    });
    await flushPromises();

    expect(remember).toHaveBeenCalledWith('word exclude:車 grammar:te-iru -grammar:kara', undefined);
  });

  test('a grammar-only search is remembered too', async () => {
    route.path = '/search';
    route.params = { query: '' };
    route.query = { grammar: 'te-iru' };
    render({
      sentenceData: { results: [{ segment: { publicId: 'a' } }], pagination: { cursor: null, hasMore: false } },
    });
    await flushPromises();

    expect(remember).toHaveBeenCalledWith('grammar:te-iru', undefined);
  });

  test('sentence_searched carries how the bar’s filters were made', async () => {
    consumeFilterUsage.mockReturnValueOnce({ filter_keys: ['exact'], filter_keys_menu: ['exact'] });
    render({
      sentenceData: { results: [{ segment: { publicId: 'a' } }], pagination: { cursor: null, hasMore: false } },
    });
    await flushPromises();

    const searched = capture.mock.calls.find(([event]) => event === 'sentence_searched');
    expect(searched?.[1]).toMatchObject({ filter_keys: ['exact'], filter_keys_menu: ['exact'] });
  });
});

describe('deferred stats on initial render', () => {
  test('keeps the right sidebar rendered with a loading state and does not flash the hidden-results notice before stats arrive', async () => {
    hiddenMediaIds.value = ['hidden-1'];
    let resolveStats!: (value: unknown) => void;
    fetchStats.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveStats = resolve;
        }),
    );

    const wrapper = render({
      sentenceData: { results: [{ segment: { publicId: 'a' } }], pagination: { cursor: null, hasMore: false } },
      initialStatsOutcome: null,
    });
    await nextTick();

    // Right sidebar filter panel (and its `#before` controls) is mounted immediately while stats load.
    const filterContent = wrapper.find('[data-loading="true"]');
    expect(filterContent.exists()).toBe(true);
    expect(wrapper.find('search-segment-filter-sort-content-stub').exists()).toBe(true);

    // Only the deferred stats load runs — no bogus hidden-results probe or flashing info banner while stats are pending.
    expect(fetchStats).toHaveBeenCalledTimes(1);
    expect(wrapper.find('[data-testid="hidden-notice"]').exists()).toBe(false);

    resolveStats({
      status: 'ok',
      data: {
        media: [{ mediaPublicId: 'm1', matchCount: 2 }],
        categories: [{ category: 'ANIME', count: 2 }],
      },
    });
    await flushPromises();

    expect(wrapper.find('[data-loading="true"]').exists()).toBe(false);
    expect(fetchStats).toHaveBeenCalledTimes(1);
  });
});
