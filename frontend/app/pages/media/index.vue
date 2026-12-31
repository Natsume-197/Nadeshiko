<script setup lang="ts">
import {
  mdiBookCheckOutline,
  mdiGrid,
  mdiMagnify,
  mdiClose,
  mdiFormatListBulletedSquare,
  mdiPencilOutline,
  mdiPlus,
  mdiSortDescending,
} from '@mdi/js';
import { useTimeoutFn } from '@vueuse/core';
import type { Category, Media, MediaListResponse } from '@brigadasos/nadeshiko-sdk';
import { userStore } from '@/stores/auth';
import { useVocabulary } from '~/composables/useVocabulary';
import { handleApiError } from '~/utils/apiError';
import { DEFAULT_OG_IMAGE_PATH } from '~/utils/metaTags';
import { reportError } from '~/utils/reportError';
import { mediaBrowsePath, mediaEpisodesPath } from '~/utils/routes';
import MediaCard from '~/components/media/MediaCard.vue';
import MediaFilterBuilder, { type FilterFieldDef } from '~/components/media/MediaFilterBuilder.vue';
import { useMediaLabels } from '~/composables/useMediaLabels';
import { trackerIconPath } from '~/utils/trackerIcons';

const { t } = useI18n();
const { formatNumber } = useFormat();
const { mediaReleaseLabel, optionLabel } = useMediaLabels();

useSeoMeta({
  title: () => t('seo.media.title'),
  ogTitle: () => t('seo.media.title'),
  description: () => t('seo.media.description'),
  ogDescription: () => t('seo.media.description'),
  ogImage: `${useRequestURL().origin}${DEFAULT_OG_IMAGE_PATH}`,
  twitterCard: 'summary_large_image',
  twitterTitle: () => t('seo.media.title'),
  twitterDescription: () => t('seo.media.description'),
});

const sdk = useNadeshikoSdk();
const router = useRouter();
const route = useRoute();
const localePath = useLocalePath();

useSchemaOrg([
  defineWebPage({ '@type': 'CollectionPage' }),
  defineBreadcrumb({
    itemListElement: [
      { name: t('navbar.buttons.home'), item: localePath('/') },
      { name: t('seo.media.title'), item: localePath('/media') },
    ],
  }),
]);

const { scrollToTop } = useQuerySync();
const { mediaName } = useMediaName();
const { isCategoryHidden, hasHiddenCategories } = useHiddenCategories();
const user = userStore();

function openCoverageSetup() {
  if (!user.isLoggedIn) return useLoginModal().openLoginModal('smart_search');
  void router.push(localePath('/tools/vocabulary?tab=sources&from=media'));
}

const mediaToEdit = ref<Media | null>(null);

const openEditModal = (mediaInfo: Media) => {
  mediaToEdit.value = mediaInfo;
};

const onEditSuccess = (updatedMedia: Media | null) => {
  if (!updatedMedia) return;
  const index = media.value.findIndex((m) => m.publicId === updatedMedia.publicId);
  const current = media.value[index];
  if (current) {
    media.value[index] = { ...current, ...updatedMedia };
  }
};

const onDeleteSuccess = (mediaPublicId: string) => {
  media.value = media.value.filter((m) => m.publicId !== mediaPublicId);
};

const allowedFilterTypes = new Set<string>(['ANIME', 'JDRAMA', 'YOUTUBE', 'AUDIOBOOK']);
const pageSize = 28;

const normalizeView = (value: unknown) => (value === 'grid' ? 'grid' : 'list');
const normalizeQuery = (value: unknown) => (typeof value === 'string' ? value : '');
const normalizeCategory = (value: unknown): Category | '' => {
  const category = typeof value === 'string' ? value : '';
  return allowedFilterTypes.has(category) ? (category as Category) : '';
};

const currentView = computed(() => normalizeView(route.query.view));
const searchQuery = computed(() => normalizeQuery(route.query.query));
const filterCategory = computed(() => normalizeCategory(route.query.category));

// Changing search/category drops the opaque cursor and starts again at page one.
const pageCursor = computed(() => (typeof route.query.cursor === 'string' ? route.query.cursor : undefined));

const filterKeys = ['category', 'genre', 'tag', 'studio', 'difficulty', 'length', 'year', 'season', 'format', 'minCoverage', 'sort'] as const;
type FilterKey = (typeof filterKeys)[number];
type MediaBrowseParams = Partial<Record<FilterKey | 'view' | 'query', string>>;

const allowedDifficulties = new Set(['EASY', 'MEDIUM', 'HARD']);
const allowedLengths = new Set(['SHORT', 'MEDIUM', 'LONG']);
const allowedSorts = new Set(['RECENT', 'EASIEST', 'HARDEST', 'SHORTEST', 'LONGEST', 'MOST_SENTENCES', 'COVERAGE']);
const MIN_COVERAGE_OPTIONS = ['70', '80', '90', '95'];

const filters = computed(() => {
  const rawDifficulty = normalizeQuery(route.query.difficulty);
  const rawLength = normalizeQuery(route.query.length);
  const rawSort = normalizeQuery(route.query.sort);
  return {
    category: filterCategory.value,
    genre: normalizeQuery(route.query.genre),
    tag: normalizeQuery(route.query.tag),
    studio: normalizeQuery(route.query.studio),
    difficulty: allowedDifficulties.has(rawDifficulty) ? rawDifficulty : '',
    length: allowedLengths.has(rawLength) ? rawLength : '',
    year: /^[1-9]\d{0,3}$/.test(normalizeQuery(route.query.year)) ? String(route.query.year) : '',
    season: normalizeQuery(route.query.season),
    format: normalizeQuery(route.query.format),
    minCoverage: MIN_COVERAGE_OPTIONS.find((pct) => pct === route.query.minCoverage) ?? '',
    sort: allowedSorts.has(rawSort) ? rawSort : '',
  };
});

const apiFilters = computed(() => ({
  category: filters.value.category || undefined,
  genre: filters.value.genre || undefined,
  tag: filters.value.tag || undefined,
  studio: filters.value.studio || undefined,
  difficulty: (filters.value.difficulty || undefined) as 'EASY' | 'MEDIUM' | 'HARD' | undefined,
  length: (filters.value.length || undefined) as 'SHORT' | 'MEDIUM' | 'LONG' | undefined,
  year: Number(filters.value.year) || undefined,
  season: filters.value.season || undefined,
  format: filters.value.format || undefined,
  sort: (filters.value.sort && filters.value.sort !== 'COVERAGE' ? filters.value.sort : undefined) as
    | 'RECENT'
    | 'EASIEST'
    | 'HARDEST'
    | 'SHORTEST'
    | 'LONGEST'
    | 'MOST_SENTENCES'
    | undefined,
}));

const buildQueryParams = (params: MediaBrowseParams = {}) => {
  const nextView = normalizeView(params.view ?? currentView.value);
  const nextQuery = normalizeQuery(params.query ?? searchQuery.value);
  const nextCategory = normalizeCategory(params.category ?? filterCategory.value);

  return {
    view: nextView,
    query: nextQuery || undefined,
    category: nextCategory || undefined,
    genre: (params.genre ?? filters.value.genre) || undefined,
    tag: (params.tag ?? filters.value.tag) || undefined,
    studio: (params.studio ?? filters.value.studio) || undefined,
    difficulty: (params.difficulty ?? filters.value.difficulty) || undefined,
    length: (params.length ?? filters.value.length) || undefined,
    year: (params.year ?? filters.value.year) || undefined,
    season: (params.season ?? filters.value.season) || undefined,
    format: (params.format ?? filters.value.format) || undefined,
    minCoverage: (params.minCoverage ?? filters.value.minCoverage) || undefined,
    sort: (params.sort ?? filters.value.sort) || undefined,
  };
};

// Crawlers do not scroll; a real next-page link also supports readers without JS.
// Use the initial response's opaque cursor, not appended pagination state or a guessed
// backend cursor format. Hide the link after scrolling appends a page.
// canonical.ts preserves cursor and category (and drops view), so omit view here to keep crawl URLs canonical.
const nextPageLink = computed(() => {
  const cursor = initialResponse.value?.cursor;
  if (!cursor) return null;
  const { view: _view, ...canonicalQuery } = buildQueryParams();
  return localePath({ path: '/media', query: { ...canonicalQuery, cursor } });
});

const categoryLinks = computed(() => [
  { key: '' as const, label: t('searchContainer.categoryAll'), to: localePath('/media') },
  { key: 'ANIME' as const, label: t('searchContainer.categoryAnime'), to: localePath({ path: '/media', query: { category: 'ANIME' } }) },
  { key: 'JDRAMA' as const, label: t('searchContainer.categoryLiveaction'), to: localePath({ path: '/media', query: { category: 'JDRAMA' } }) },
  { key: 'YOUTUBE' as const, label: t('searchContainer.categoryYoutube'), to: localePath({ path: '/media', query: { category: 'YOUTUBE' } }) },
  { key: 'AUDIOBOOK' as const, label: t('searchContainer.categoryAudiobook'), to: localePath({ path: '/media', query: { category: 'AUDIOBOOK' } }) },
]);

const updateUrl = async (params: MediaBrowseParams = {}) => {
  const nextQuery = buildQueryParams(params);
  await router.push({ query: nextQuery });
};

const sortByCoverage = computed(() => filters.value.sort === 'COVERAGE');
const minCoverage = computed(() => (user.isLoggedIn ? Number(filters.value.minCoverage) : 0));
/** Only the server can order or filter the whole catalogue by the reader's coverage; this page holds part of it. */
const byCoverage = computed(() => user.isLoggedIn && (sortByCoverage.value || minCoverage.value > 0));

function fetchCatalogPage(cursor: string | undefined) {
  const request = { query: searchQuery.value || undefined, take: pageSize, ...apiFilters.value, cursor };
  if (!byCoverage.value || !requestFetch) return sdk.listMedia(request);
  return requestFetch<Pick<MediaListResponse, 'media' | 'filters' | 'pagination'>>(
    '/v1/search/comprehension/media/catalog',
    {
      method: 'POST',
      body: {
        ...request,
        sort: sortByCoverage.value ? 'COVERAGE' : request.sort,
        minCoverage: minCoverage.value || undefined,
      },
    },
  );
}

const media = ref<Media[]>([]);
const { hasMore, loadingMore, loadMore: fetchNextPage, seed: seedPagination } = useCursorPagination();

const {
  overview: vocabOverview,
  isEnabled: vocabEnabled,
  hasProfile: vocabHasProfile,
  mediaComprehension,
  loadOverview: loadVocabOverview,
  loadMediaComprehension,
} = useVocabulary();

const requestFetch =
  typeof useRequestFetch === 'function' ? useRequestFetch() : typeof $fetch === 'function' ? $fetch : null;

const {
  data: initialResponse,
  pending,
  error,
  refresh,
} = await useAsyncData(
  () =>
    `search-media-${JSON.stringify([
      searchQuery.value,
      apiFilters.value,
      pageCursor.value,
      byCoverage.value && [sortByCoverage.value, minCoverage.value],
    ])}`,
  async () => {
    const raw = await fetchCatalogPage(pageCursor.value);
    const list = raw?.media ?? [];

    // Fetch personal comprehension during SSR as well so logged-in readers get 0 ms first paint with zero layout shift.
    // On the server each personal request gives up after a short wait; the browser asks again after mount.
    const personalTimeout = import.meta.server ? 1000 : undefined;
    let ssrOverview: typeof vocabOverview.value = null;
    let ssrMediaComp: Record<string, (typeof mediaComprehension.value)[string]> | null = null;
    if (requestFetch && user.isLoggedIn && list.length > 0) {
      try {
        const ov =
          vocabOverview.value ??
          (await requestFetch<typeof vocabOverview.value>('/v1/user/vocabulary', { timeout: personalTimeout }));
        if (ov) {
          ssrOverview = ov;
          const hasProf =
            ov.enabled &&
            (ov.counts.known > 0 ||
              ov.counts.learning > 0 ||
              ov.counts.ignored > 0 ||
              Boolean(ov.frequencyBootstrapRank));
          if (hasProf) {
            const compRes = await requestFetch<{ media: Record<string, (typeof mediaComprehension.value)[string]> }>(
              '/v1/search/comprehension/media',
              {
                method: 'POST',
                body: { mediaPublicIds: list.map((m) => m.publicId) },
                timeout: personalTimeout,
              },
            );
            ssrMediaComp = compRes?.media ?? null;
          }
        }
      } catch {
        // Non-blocking: client mount will retry if needed.
      }
    }

    return {
      options: raw?.filters,
      media: list,
      hasMore: raw?.pagination?.hasMore ?? false,
      cursor: raw?.pagination?.cursor ?? null,
      ssrOverview,
      ssrMediaComp,
    };
  },
  {
    server: true,
    lazy: false,
    default: () => ({
      options: undefined,
      media: [] as Media[],
      hasMore: false,
      cursor: null as string | null,
      ssrOverview: null as typeof vocabOverview.value,
      ssrMediaComp: null as Record<string, (typeof mediaComprehension.value)[string]> | null,
    }),
  },
);

const syncFromResponse = () => {
  media.value = initialResponse.value?.media ?? [];
  seedPagination(initialResponse.value);
  if (initialResponse.value?.ssrOverview) {
    vocabOverview.value = initialResponse.value.ssrOverview;
  }
  if (initialResponse.value?.ssrMediaComp) {
    mediaComprehension.value = {
      ...mediaComprehension.value,
      ...initialResponse.value.ssrMediaComp,
    };
  }
};

syncFromResponse();

if (import.meta.client) {
  const posthog = usePostHog();
  posthog?.capture('media_browsed', {
    category: filterCategory.value,
    search_query: searchQuery.value,
  });
}

watch(initialResponse, () => {
  syncFromResponse();
});

const showHidden = ref(false);

// My list: the catalog titles on the reader's AniList / MAL list, fetched whole (the catalog itself is paginated).
const { state: trackerState, isConnected: trackerConnected, load: loadTracker } = useTrackerSync();
const trackerProvider = computed(() => trackerState?.value?.connection?.provider ?? 'ANILIST');
const trackerEntriesById = computed(
  () => new Map((trackerState?.value?.entries ?? []).map((entry) => [entry.mediaPublicId, entry])),
);
const TRACKER_STATUSES = ['WATCHING', 'COMPLETED', 'PLANNING', 'PAUSED', 'DROPPED'] as const;
const myListFilter = ref<string>('');
const myListOnly = computed(() => Boolean(myListFilter.value && myListFilter.value !== 'NOT_IN_LIST'));
const myListMedia = ref<Media[] | null>(null);
const myListLoading = ref(false);

async function setMyListFilter(value: string) {
  myListFilter.value = value;
  usePostHog()?.capture('media_my_list_toggled', { on: Boolean(value), mode: value || 'off' });
  if (!value || value === 'NOT_IN_LIST' || myListMedia.value !== null) return;
  myListLoading.value = true;
  try {
    const res = await $fetch<{ media: Media[] }>('/v1/user/connections/tracker/media');
    myListMedia.value = res.media;
  } catch (fetchError) {
    myListFilter.value = '';
    handleApiError('media:my-list-failed', fetchError);
  } finally {
    myListLoading.value = false;
  }
}

function myListOptionLabel(value: string): string {
  if (!value) return '';
  if (value === 'ALL') return t('mediaBrowse.filters.listOptions.all');
  if (value === 'NOT_IN_LIST') return t('mediaBrowse.filters.listOptions.notInList');
  if (value.startsWith('custom:')) return value.slice('custom:'.length);
  return t(`trackerTitle.status.${value}`);
}

/** My list narrowed like the catalog: by status/custom list, category, filters, and search query. */
const myListFiltered = computed(() => {
  const term = searchQuery.value.trim().toLowerCase();
  const mode = myListFilter.value;
  const entries = trackerEntriesById.value;
  return (myListMedia.value ?? []).filter((m) => {
    if (mode && mode !== 'ALL') {
      const entry = entries.get(m.publicId);
      if (mode.startsWith('custom:')) {
        if (!entry?.customLists.includes(mode.slice('custom:'.length))) return false;
      } else if (entry?.status !== mode) {
        return false;
      }
    }
    if (filterCategory.value && m.category !== filterCategory.value) return false;
    const { genre, tag, studio, difficulty, length, year, season, format } = apiFilters.value;
    if (genre && !m.genres?.includes(genre)) return false;
    if (tag && !m.tags?.includes(tag)) return false;
    if (studio && m.studio !== studio) return false;
    if (difficulty === 'EASY') {
      const ok = m.difficultyScore != null ? m.difficultyScore < 4.5 : m.avgDifficulty != null && m.avgDifficulty < 3000;
      if (!ok) return false;
    }
    if (difficulty === 'MEDIUM') {
      const ok =
        m.difficultyScore != null
          ? m.difficultyScore >= 4.5 && m.difficultyScore < 6.8
          : m.avgDifficulty != null && m.avgDifficulty >= 3000 && m.avgDifficulty < 3085;
      if (!ok) return false;
    }
    if (difficulty === 'HARD') {
      const ok = m.difficultyScore != null ? m.difficultyScore >= 6.8 : m.avgDifficulty != null && m.avgDifficulty >= 3085;
      if (!ok) return false;
    }
    if (length === 'SHORT' && (m.episodeCount <= 0 || m.episodeCount > 12)) return false;
    if (length === 'MEDIUM' && (m.episodeCount < 13 || m.episodeCount > 26)) return false;
    if (length === 'LONG' && m.episodeCount < 27) return false;
    if (year && m.seasonYear !== year) return false;
    if (season && m.seasonName !== season) return false;
    if (format && m.airingFormat !== format) return false;
    if (!term) return true;
    return [m.nameEn, m.nameJa, m.nameRomaji].some((name) => name?.toLowerCase().includes(term));
  });
});
const filteredMedia = computed(() => {
  let list = myListOnly.value ? myListFiltered.value : media.value;

  if (myListFilter.value === 'NOT_IN_LIST') {
    const entries = trackerEntriesById.value;
    list = list.filter((m) => !entries.has(m.publicId));
  }

  if (!showHidden.value && hasHiddenCategories.value && !filterCategory.value) {
    // An explicitly requested category overrides category hiding, as on search.
    // Individually hidden titles only hide sentences from search, never from the /media catalog.
    list = list.filter((m) => !(m.category && isCategoryHidden(m.category)));
  }

  // The catalogue already comes filtered and ordered by coverage. My list is whole here, so the page does it.
  if (!myListOnly.value) return list;

  if (minCoverage.value > 0 && vocabEnabled.value && vocabHasProfile.value) {
    const comp = mediaComprehension.value;
    list = list.filter((m) => {
      const stats = comp[m.publicId];
      return stats && stats.totalRated > 0 && stats.knownWordPct >= minCoverage.value;
    });
  }

  if (sortByCoverage.value && vocabEnabled.value && vocabHasProfile.value) {
    const comp = mediaComprehension.value;
    return [...list].sort((a, b) => {
      const sa = comp[a.publicId];
      const sb = comp[b.publicId];
      const pctA = sa && sa.totalRated > 0 ? sa.knownWordPct : -1;
      const pctB = sb && sb.totalRated > 0 ? sb.knownWordPct : -1;
      return pctB - pctA;
    });
  }

  return list;
});

const hasHiddenContent = computed(() => hasHiddenCategories.value);

const loading = computed(() => pending.value);
const query = ref(searchQuery.value);

watch(searchQuery, (value) => {
  if (value !== query.value) {
    query.value = value;
  }
});

// Cancel pending URL pushes on unmount so they cannot navigate the reader back here.
const { start: scheduleUrlUpdate, stop: cancelUrlUpdate } = useTimeoutFn(
  (value: string) => {
    updateUrl({ query: value.trim() });
  },
  300,
  { immediate: false },
);

watch(query, (value) => {
  cancelUrlUpdate();
  if (value === searchQuery.value) {
    return;
  }

  scheduleUrlUpdate(value);
});

watch(error, (fetchError) => {
  if (fetchError) {
    reportError('media:list-fetch-failed', fetchError);
  }
});

const setGridView = () => {
  updateUrl({ view: 'grid' });
};

const setListView = () => {
  updateUrl({ view: 'list' });
};

const loadMore = async () => {
  const outcome = await fetchNextPage(async (cursor) => {
    try {
      const raw = await fetchCatalogPage(cursor ?? undefined);
      return {
        media: raw?.media ?? [],
        hasMore: raw?.pagination?.hasMore ?? false,
        cursor: raw?.pagination?.cursor ?? null,
      };
    } catch (error) {
      // Report failed pagination rather than making it look like the end of the catalogue.
      handleApiError('media:load-more-failed', error, { toastKey: 'mediaBrowse.loadMoreError' });
      return null;
    }
  });

  if (outcome.status !== 'ok') return;
  // A title can come again when the reader's words changed since the page before.
  const shown = new Set(media.value.map((m) => m.publicId));
  media.value = [...media.value, ...outcome.page.media.filter((m) => !shown.has(m.publicId))];
};

const filterOptions = computed(() => {
  const options = initialResponse.value?.options;
  return {
    category: [...allowedFilterTypes],
    genre: options?.genres ?? [],
    tag: options?.tags ?? [],
    studio: options?.studios ?? [],
    difficulty: ['EASY', 'MEDIUM', 'HARD'],
    length: ['SHORT', 'MEDIUM', 'LONG'],
    year: options?.years.map(String) ?? [],
    season: ['WINTER', 'SPRING', 'SUMMER', 'FALL'].filter((s) => options?.seasons.includes(s)),
    format: options?.formats ?? [],
    sort: [
      'RECENT',
      'EASIEST',
      'HARDEST',
      'SHORTEST',
      'LONGEST',
      'MOST_SENTENCES',
      ...(vocabEnabled.value && vocabHasProfile.value ? ['COVERAGE'] : []),
    ],
  };
});
const activeFilters = computed(() =>
  filterKeys.filter((key) => key !== 'sort' && key !== 'minCoverage' && filters.value[key]),
);
type PanelFilterKey = 'genre' | 'tag' | 'studio' | 'difficulty' | 'length' | 'year' | 'season' | 'format';
const panelFilterKeys = computed<readonly PanelFilterKey[]>(() => {
  if (filterCategory.value === 'YOUTUBE' || filterCategory.value === 'AUDIOBOOK') {
    return ['genre', 'tag', 'difficulty', 'length', 'year'];
  }
  return ['genre', 'tag', 'studio', 'difficulty', 'length', 'year', 'season', 'format'];
});

const filterBuilder = ref<InstanceType<typeof MediaFilterBuilder> | null>(null);

const filterBuilderFields = computed<FilterFieldDef[]>(() => {
  const fields: FilterFieldDef[] = [
    {
      key: 'category',
      label: t('mediaBrowse.filters.category'),
      value: filters.value.category,
      valueLabel: filters.value.category ? optionLabel('category', filters.value.category) : '',
      options: categoryLinks.value.filter((cat) => cat.key).map((cat) => ({ value: cat.key, label: cat.label })),
    },
    ...panelFilterKeys.value.map((key) => {
      const values = [...filterOptions.value[key]];
      const current = filters.value[key];
      if (current && !values.includes(current)) values.unshift(current);
      return {
        key,
        label: t(`mediaBrowse.filters.${key}`),
        value: current,
        valueLabel: current ? optionLabel(key, current) : '',
        options: values.map((value) => ({ value, label: optionLabel(key, value) })),
      };
    }),
  ];

  if (trackerConnected.value) {
    const entries = trackerState?.value?.entries ?? [];
    const countsByStatus = new Map<string, number>();
    for (const entry of entries) {
      countsByStatus.set(entry.status, (countsByStatus.get(entry.status) ?? 0) + 1);
    }
    const listOptions = [
      {
        value: 'ALL',
        label: t('mediaBrowse.filters.listOptions.all'),
        meta: entries.length > 0 ? String(entries.length) : undefined,
      },
      ...TRACKER_STATUSES.map((status) => {
        const count = countsByStatus.get(status) ?? 0;
        return {
          value: status,
          label: t(`trackerTitle.status.${status}`),
          meta: count > 0 ? String(count) : undefined,
        };
      }),
      {
        value: 'NOT_IN_LIST',
        label: t('mediaBrowse.filters.listOptions.notInList'),
      },
      ...(trackerState?.value?.canUsePatronPerks
        ? (trackerState.value.customLists ?? []).map((name) => ({
            value: `custom:${name}`,
            label: name,
          }))
        : []),
    ];

    fields.push({
      key: 'myList',
      label: t('mediaBrowse.myList'),
      icon: trackerIconPath(trackerProvider.value),
      section: 'personal',
      value: myListFilter.value,
      valueLabel: myListOptionLabel(myListFilter.value),
      options: listOptions,
    });
  }

  if (vocabEnabled.value && vocabHasProfile.value) {
    fields.push({
      key: 'minCoverage',
      label: t('mediaBrowse.filters.minCoverage'),
      icon: mdiBookCheckOutline,
      section: 'personal',
      value: filters.value.minCoverage,
      valueLabel: minCoverage.value ? `≥ ${minCoverage.value}%` : '',
      options: MIN_COVERAGE_OPTIONS.map((pct) => ({ value: pct, label: `≥ ${pct}%` })),
    });
  }

  return fields;
});

function handleBuilderSet(key: string, value: string) {
  if (key === 'myList') {
    void setMyListFilter(value);
    return;
  }
  changeFilter(key as FilterKey, value);
}

const sortSelectOptions = computed(() => {
  const values = [...filterOptions.value.sort];
  const current = filters.value.sort;
  if (current && !values.includes(current)) values.unshift(current);
  return [
    { value: '', label: t('mediaBrowse.filters.sortOptions.default') },
    ...values.map((value) => ({ value, label: optionLabel('sort', value) })),
  ];
});

function changeFilter(key: FilterKey, value: string) {
  cancelUrlUpdate();
  const params: MediaBrowseParams = { [key]: value, query: query.value.trim() };
  // Switching categories can invalidate a format, season, studio or tag specific to the previous catalog.
  if (key === 'category' && value) {
    Object.assign(params, { genre: '', tag: '', studio: '', year: '', season: '', format: '' });
  }
  updateUrl(params);
}

function clearFilters() {
  cancelUrlUpdate();
  myListFilter.value = '';
  if (!searchQuery.value) query.value = '';
  updateUrl({
    category: '',
    genre: '',
    tag: '',
    studio: '',
    difficulty: '',
    length: '',
    year: '',
    season: '',
    format: '',
    minCoverage: '',
    sort: '',
    query: '',
  });
}

const trackMediaSelected = (mediaInfo: Media, viewMode: string) => {
  const posthog = usePostHog();
  posthog?.capture('media_selected', {
    media_id: mediaInfo.publicId,
    media_name: mediaName(mediaInfo),
    view_mode: viewMode,
  });
};

const onSentinelVisible = () => {
  if (hasMore.value && !loadingMore.value && !loading.value) {
    loadMore();
  }
};

watch([searchQuery, ...filterKeys.map((key) => () => filters.value[key])], () => {
  scrollToTop();
});

onMounted(async () => {
  if (user.isLoggedIn) void loadTracker();
  await loadVocabOverview();
  if (vocabEnabled.value && vocabHasProfile.value && filteredMedia.value.length > 0) {
    void loadMediaComprehension(filteredMedia.value.map((m) => m.publicId));
  }
});

watch(
  () => [filteredMedia.value.map((m) => m.publicId).join(','), vocabEnabled.value, vocabHasProfile.value] as const,
  ([, enabled, hasProf]) => {
    if (import.meta.client && enabled && hasProf && filteredMedia.value.length > 0) {
      void loadMediaComprehension(filteredMedia.value.map((m) => m.publicId));
    }
  },
);
</script>

<template>
  <div class="nd-page-narrow min-h-screen px-4 pb-6 pt-5 md:px-0 sm:pt-7">
      <div class="inline-flex justify-between items-center w-full mb-3">
        <h1 class="text-[2.5rem] font-extrabold dark:text-white pl-4 leading-tight relative before:content-[''] before:absolute before:left-0 before:top-1 before:bottom-1 before:w-1 before:bg-button-accent-main before:rounded-sm">
          {{ $t('animeList.fullListTitle') }}
        </h1>
      </div>

      <div class="mb-4 mt-3 space-y-2">
        <div class="flex flex-wrap items-center gap-2">
          <label class="relative flex min-w-[13rem] flex-1 items-center">
            <span class="sr-only">{{ t('mediaBrowse.filters.search') }}</span>
            <UiBaseIcon :path="mdiMagnify" class="pointer-events-none absolute left-3 text-ink-muted" size="17" />
            <input
              v-model="query"
              type="search"
              data-testid="media-search-input"
              class="nd-input !h-9 !pl-9 !pr-3 focus:!border-open focus-visible:!border-open"
              :placeholder="t('mediaBrowse.filters.placeholder')"
            />
          </label>

          <MediaFilterBuilder
            ref="filterBuilder"
            :fields="filterBuilderFields"
            :has-hidden-content="hasHiddenContent"
            :show-hidden="showHidden"
            :show-coverage-hook="!user.isLoggedIn || (vocabEnabled && !vocabHasProfile)"
            @set="handleBuilderSet"
            @clear-all="clearFilters"
            @toggle-hidden="showHidden = !showHidden"
            @open-coverage-setup="openCoverageSetup"
          />

          <UiSelectMenu
            :model-value="filters.sort"
            :options="sortSelectOptions"
            :label="t('mediaBrowse.filters.sort')"
            :icon="mdiSortDescending"
            align="end"
            test-id="media-sort-dropdown"
            @update:model-value="changeFilter('sort', $event)"
          />

          <div class="inline-flex h-9 shrink-0 items-center gap-0.5 rounded-lg border border-hairline bg-surface-lift p-0.5">
            <button
              v-for="view in (['grid', 'list'] as const)"
              :key="view"
              type="button"
              :data-testid="`${view}-view-button`"
              :aria-label="t(`mediaBrowse.filters.${view}`)"
              :aria-pressed="currentView === view"
              class="flex size-8 items-center justify-center rounded-md transition-colors"
              :class="currentView === view ? 'bg-card-background text-brand shadow-sm' : 'text-ink-muted hover:text-ink'"
              @click="view === 'grid' ? setGridView() : setListView()"
            >
              <UiBaseIcon :path="view === 'grid' ? mdiGrid : mdiFormatListBulletedSquare" size="18" />
            </button>
          </div>
        </div>

        <div
          v-if="activeFilters.length || searchQuery || myListFilter || minCoverage > 0 || showHidden"
          class="flex flex-wrap items-center gap-1.5"
        >
          <span
            v-for="key in activeFilters"
            :key="key"
            class="inline-flex h-7 max-w-full items-center overflow-hidden rounded-md border border-hairline bg-card-background text-xs"
          >
            <button
              type="button"
              class="inline-flex h-full items-center gap-1 px-2 text-ink-muted hover:bg-control-hover hover:text-ink"
              @click="filterBuilder?.openMenu(key)"
            >
              <span>{{ t(`mediaBrowse.filters.${key}`) }}</span>
              <span class="font-semibold text-ink">{{ optionLabel(key, filters[key]) }}</span>
            </button>
            <button
              type="button"
              :aria-label="optionLabel(key, filters[key])"
              class="inline-flex h-full items-center border-s border-hairline px-1.5 text-ink-muted hover:bg-control-hover hover:text-ink"
              @click="changeFilter(key, '')"
            >
              <UiBaseIcon :path="mdiClose" size="13" w="w-3.5" h="h-3.5" />
            </button>
          </span>

          <span
            v-if="minCoverage > 0"
            class="inline-flex h-7 items-center overflow-hidden rounded-md border border-hairline bg-card-background text-xs"
          >
            <button
              type="button"
              class="inline-flex h-full items-center gap-1 px-2 text-ink-muted hover:bg-control-hover hover:text-ink"
              @click="filterBuilder?.openMenu('minCoverage')"
            >
              <span>{{ t('mediaBrowse.filters.minCoverage') }}</span>
              <span class="font-semibold text-ink">≥ {{ minCoverage }}%</span>
            </button>
            <button
              type="button"
              class="inline-flex h-full items-center border-s border-hairline px-1.5 text-ink-muted hover:bg-control-hover hover:text-ink"
              @click="changeFilter('minCoverage', '')"
            >
              <UiBaseIcon :path="mdiClose" size="13" w="w-3.5" h="h-3.5" />
            </button>
          </span>

          <span
            v-if="myListFilter"
            class="inline-flex h-7 items-center overflow-hidden rounded-md border border-hairline bg-card-background text-xs"
          >
            <button
              type="button"
              class="inline-flex h-full items-center gap-1 px-2 text-ink-muted hover:bg-control-hover hover:text-ink"
              @click="filterBuilder?.openMenu('myList')"
            >
              <UiBaseIcon :path="trackerIconPath(trackerProvider)" size="13" w="w-3.5" h="h-3.5" />
              <span>{{ t('mediaBrowse.myList') }}</span>
              <span class="font-semibold text-ink">{{ myListOptionLabel(myListFilter) }}</span>
            </button>
            <button
              type="button"
              :aria-label="myListOptionLabel(myListFilter)"
              class="inline-flex h-full items-center border-s border-hairline px-1.5 text-ink-muted hover:bg-control-hover hover:text-ink"
              @click="setMyListFilter('')"
            >
              <UiBaseIcon :path="mdiClose" size="13" w="w-3.5" h="h-3.5" />
            </button>
          </span>

          <button
            v-if="showHidden"
            type="button"
            class="inline-flex h-7 items-center gap-1 rounded-md border border-hairline bg-card-background px-2 text-xs font-medium text-ink hover:bg-control-hover"
            @click="showHidden = false"
          >
            <span>{{ t('mediaBrowse.showHiddenMedia') }}</span>
            <UiBaseIcon :path="mdiClose" size="13" w="w-3.5" h="h-3.5" />
          </button>

          <button
            v-if="activeFilters.length || searchQuery || myListFilter || minCoverage > 0"
            type="button"
            class="px-1.5 text-xs text-ink-muted hover:text-ink"
            @click="clearFilters"
          >
            {{ t('mediaBrowse.filters.clear') }}
          </button>
        </div>
      </div>
      <div v-if="error && media.length === 0 && !loading" class="py-12 text-center text-sm" data-testid="media-load-error">
        <p class="text-red-400">{{ t('mediaBrowse.loadError') }}</p>
        <button
          type="button"
          class="mt-3 py-1.5 px-3 text-xs font-bold rounded-lg bg-white/10 text-white hover:bg-white/20 transition-colors"
          @click="refresh()"
        >
          {{ t('searchContainer.retryButton') }}
        </button>
      </div>
      <div
        v-else-if="!loading && !myListLoading && filteredMedia.length === 0"
        data-testid="media-empty"
        class="mt-4 flex flex-col items-center gap-3 rounded-xl border border-dashed border-hairline bg-surface/50 px-6 py-14 text-center"
      >
        <p class="text-base font-semibold text-ink">
          {{ searchQuery ? t('mediaBrowse.emptySearch', { query: searchQuery }) : t('mediaBrowse.empty') }}
        </p>
        <p class="max-w-md text-sm text-ink-muted">{{ t('mediaBrowse.requestHint') }}</p>
        <NuxtLink
          data-testid="media-empty-request-cta"
          :to="localePath(searchQuery ? { path: '/requests', query: { q: searchQuery } } : '/requests')"
          class="nd-btn-accent mt-1 inline-flex h-10 items-center gap-1.5 px-4"
        >
          <UiBaseIcon :path="mdiPlus" w="w-4" h="h-4" size="18" />
          <span>{{ t('mediaBrowse.requestCta') }}</span>
        </NuxtLink>
      </div>
      <div
        v-else-if="currentView === 'grid'"
        data-testid="media-grid"
        class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3 md:gap-4 lg:gap-5"
      >
        <div v-if="loading && filteredMedia.length === 0" v-for="i in pageSize" :key="i" class="flex flex-col items-center animate-pulse">
          <div class="relative w-full overflow-hidden rounded-lg bg-[rgb(var(--c-white)_/_0.06)] aspect-[2/3]"></div>
          <div class="mt-2 w-full h-4  rounded"></div>
        </div>

        <div
          v-if="!loading || filteredMedia.length > 0"
          v-for="(mediaInfo, index) in filteredMedia"
          :key="mediaInfo.publicId"
          data-testid="media-card-container"
          class="flex flex-col items-center"
        >
          <div
            class="relative w-full overflow-hidden rounded-lg shadow-lg transition-all bg-[rgb(var(--c-white)_/_0.06)] aspect-[2/3]"
          >
            <NuxtLink
              data-testid="media-card"
              class="absolute inset-0"
              :to="localePath(mediaBrowsePath(mediaInfo))"
              @click="trackMediaSelected(mediaInfo, 'grid')"
            >
              <MediaCover
                :media="mediaInfo"
                :alt="mediaName(mediaInfo) || mediaInfo.nameEn || mediaInfo.nameRomaji || mediaInfo.nameJa || 'Media cover image'"
              />
            </NuxtLink>
            <span v-if="mediaReleaseLabel(mediaInfo)" class="pointer-events-none absolute bottom-2 left-2 rounded-md bg-black/80 px-2 py-1 text-xs font-semibold text-white">
              {{ [optionLabel('format', mediaInfo.airingFormat || ''), mediaReleaseLabel(mediaInfo)].filter(Boolean).join(' · ') }}
            </span>
            <button type="button"
              v-if="user.isAdmin"
              class="absolute top-2 right-2 w-7 h-7 flex items-center justify-center rounded bg-neutral-900/70 text-white hover:bg-neutral-900/90 transition-colors"
              @click.stop="openEditModal(mediaInfo)"
            >
              <UiBaseIcon :path="mdiPencilOutline" w="w-4" h="h-4" size="16" />
            </button>
          </div>
          <NuxtLink :to="localePath(mediaBrowsePath(mediaInfo))" class="mt-2 text-center justify-center flex flex-col items-center">
            <h3 lang="ja" data-testid="media-card-title" class="text-sm text-center font-semibold line-clamp-2 dark:text-gray-100">
              {{ mediaName(mediaInfo) }}
            </h3>
          </NuxtLink>
          <div class="text-center mt-1 mb-5 justify-center flex flex-col items-center">
            <h3 class="text-sm text-center font-medium dark:text-gray-300">
              {{ formatNumber(mediaInfo.segmentCount) }} {{ $t('animeList.sentenceCount') }}
            </h3>
            <h3 class="text-sm text-center font-medium dark:text-gray-300">
              <NuxtLink
                v-if="mediaEpisodesPath(mediaInfo)"
                data-testid="media-card-episodes-link"
                :to="localePath(mediaEpisodesPath(mediaInfo) ?? '')"
                class="underline decoration-dotted underline-offset-2 hover:text-white"
              ><MediaCountLabel :media="mediaInfo" /></NuxtLink>
              <MediaCountLabel v-else :media="mediaInfo" />
            </h3>
            <div
              v-if="vocabEnabled && vocabHasProfile && mediaComprehension[mediaInfo.publicId]?.totalRated"
              class="mt-1 flex flex-col items-center gap-1 w-full max-w-[140px]"
            >
              <p class="text-xs text-ink-muted tabular-nums">
                <span
                  class="font-medium"
                  :class="mediaComprehension[mediaInfo.publicId]!.knownWordPct >= 80 ? 'text-emerald-400' : 'text-ink'"
                >
                  {{ mediaComprehension[mediaInfo.publicId]!.knownWordPct }}%
                </span>
              </p>
              <div class="h-1 w-full overflow-hidden rounded-full bg-white/10">
                <div
                  class="h-full rounded-full transition-all"
                  :class="mediaComprehension[mediaInfo.publicId]!.knownWordPct >= 80 ? 'bg-emerald-400/80' : 'bg-sky-400/70'"
                  :style="{ width: `${mediaComprehension[mediaInfo.publicId]!.knownWordPct}%` }"
                />
              </div>
            </div>
          </div>
        </div>
      </div>
      <div v-if="currentView === 'list'" class="tab-content">
        <div v-if="loading && filteredMedia.length === 0" v-for="i in pageSize" :key="i" class="w-full relative mb-4 animate-pulse">
          <div
            class="relative flex flex-col z-20 items-center sm:items-start sm:flex-row rounded-lg bg-[rgb(var(--c-white)_/_0.06)] transition-all"
          >
            <div class="relative flex-none w-[16em] h-[21em] bg-[rgb(var(--c-white)_/_0.06)] rounded-lg"></div>

            <div class="relative flex-auto p-6 z-10">
              <div class="h-6 bg-[rgb(var(--c-white)_/_0.06)] rounded mb-2"></div>
              <div class="h-4 bg-[rgb(var(--c-white)_/_0.06)] rounded w-3/4 mb-2"></div>
              <div class="h-4 bg-[rgb(var(--c-white)_/_0.06)] rounded w-1/2 mb-2"></div>
              <div class="h-4 bg-[rgb(var(--c-white)_/_0.06)] rounded w-1/4"></div>
            </div>
          </div>
        </div>
        <div
          v-if="filteredMedia.length > 0"
          v-for="(mediaInfo, index) in filteredMedia"
          :key="mediaInfo.publicId"
          data-testid="media-list-item"
          class="w-full relative mb-4"
        >
          <MediaCard
            :media-info="mediaInfo"
            @edit="openEditModal"
            @select="trackMediaSelected(mediaInfo, $event)"
          />
        </div>
      </div>

      <div v-if="loadingMore" class="flex justify-center py-8">
        <div class="animate-spin rounded-full h-8 w-8 border-b-2 border-brand-solid"></div>
      </div>

      <CommonInfiniteScrollObserver v-if="hasMore && !loading && !myListOnly" root-margin="200px" @intersect="onSentinelVisible" />

      <!-- Crawlable/no-JS pagination and category sub-indexes; hide next-page link after infinite scroll takes over. -->
      <div v-if="nextPageLink && media.length <= pageSize && !myListOnly" class="mt-6 text-center">
        <NuxtLink
          :to="nextPageLink"
          class="inline-block px-4 py-2 text-sm text-white/40 hover:text-white/70 transition-colors"
        >
          {{ $t('mediaBrowse.nextPage') }} &rarr;
        </NuxtLink>
      </div>

      <nav
        v-if="!myListOnly"
        :aria-label="$t('mediaBrowse.categoriesNav')"
        data-testid="media-category-links"
        class="sr-only"
      >
        <NuxtLink
          v-for="cat in categoryLinks"
          :key="cat.key || 'all'"
          :to="cat.to"
        >
          {{ cat.label }}
        </NuxtLink>
      </nav>

      <MediaModalMediaEdit
        v-if="user.isAdmin"
        :media="mediaToEdit"
        @update:success="onEditSuccess"
        @delete:success="onDeleteSuccess"
        @close="mediaToEdit = null"
      />
    </div>
</template>
