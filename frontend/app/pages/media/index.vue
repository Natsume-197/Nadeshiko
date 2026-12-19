<script setup lang="ts">
import {
  mdiGrid,
  mdiMagnify,
  mdiChevronDown,
  mdiClose,
  mdiFormatListBulletedSquare,
  mdiPencilOutline,
  mdiEyeOff,
  mdiPlus,
  mdiBookCheckOutline,
  mdiSortDescending,
  mdiPlaylistCheck,
} from '@mdi/js';
import { useTimeoutFn } from '@vueuse/core';
import type { Category, Media } from '@brigadasos/nadeshiko-sdk';
import { userStore } from '@/stores/auth';
import { useVocabulary } from '~/composables/useVocabulary';
import { handleApiError } from '~/utils/apiError';
import { DEFAULT_OG_IMAGE_PATH } from '~/utils/metaTags';
import { reportError } from '~/utils/reportError';
import { mediaBrowsePath, mediaEpisodesPath } from '~/utils/routes';
import MediaCard from '~/components/media/MediaCard.vue';
import { useMediaLabels } from '~/composables/useMediaLabels';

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
const { hiddenMediaIds } = useHiddenMedia();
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

const filterKeys = ['category', 'genre', 'year', 'season', 'format'] as const;
type FilterKey = (typeof filterKeys)[number];
type MediaBrowseParams = Partial<Record<FilterKey | 'view' | 'query', string>>;

const filters = computed(() => ({
  category: filterCategory.value,
  genre: normalizeQuery(route.query.genre),
  year: /^[1-9]\d{0,3}$/.test(normalizeQuery(route.query.year)) ? String(route.query.year) : '',
  season: normalizeQuery(route.query.season),
  format: normalizeQuery(route.query.format),
}));

const apiFilters = computed(() => ({
  category: filters.value.category || undefined,
  genre: filters.value.genre || undefined,
  year: Number(filters.value.year) || undefined,
  season: filters.value.season || undefined,
  format: filters.value.format || undefined,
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
    year: (params.year ?? filters.value.year) || undefined,
    season: (params.season ?? filters.value.season) || undefined,
    format: (params.format ?? filters.value.format) || undefined,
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
  () => `search-media-${JSON.stringify([searchQuery.value, apiFilters.value, pageCursor.value])}`,
  async () => {
    const raw = await sdk.listMedia({
      query: searchQuery.value || undefined,
      take: pageSize,
      ...apiFilters.value,
      cursor: pageCursor.value,
    });
    const list = raw?.media ?? [];

    // Fetch personal comprehension during SSR as well so logged-in readers get 0 ms first paint with zero layout shift.
    let ssrOverview: typeof vocabOverview.value = null;
    let ssrMediaComp: Record<string, (typeof mediaComprehension.value)[string]> | null = null;
    if (requestFetch && user.isLoggedIn && list.length > 0) {
      try {
        const ov = vocabOverview.value ?? (await requestFetch<typeof vocabOverview.value>('/v1/user/vocabulary'));
        if (ov) {
          ssrOverview = ov;
          const hasProf =
            ov.enabled &&
            (ov.counts.known > 0 ||
              ov.counts.learning > 0 ||
              ov.counts.ignored > 0 ||
              ov.frequencyBootstrapRank !== null);
          if (hasProf) {
            const compRes = await requestFetch<{ media: Record<string, (typeof mediaComprehension.value)[string]> }>(
              '/v1/search/comprehension/media',
              {
                method: 'POST',
                body: { mediaPublicIds: list.map((m) => m.publicId) },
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
const sortByCoverage = ref(false);

// My list: the catalog titles on the reader's AniList / MAL list, fetched whole (the catalog itself is paginated).
const { isConnected: trackerConnected, load: loadTracker } = useTrackerSync();
const myListOnly = ref(false);
const myListMedia = ref<Media[] | null>(null);
const myListLoading = ref(false);

async function toggleMyList() {
  myListOnly.value = !myListOnly.value;
  usePostHog()?.capture('media_my_list_toggled', { on: myListOnly.value });
  if (!myListOnly.value || myListMedia.value !== null) return;
  myListLoading.value = true;
  try {
    const res = await $fetch<{ media: Media[] }>('/v1/user/connections/tracker/media');
    myListMedia.value = res.media;
  } catch (fetchError) {
    myListOnly.value = false;
    handleApiError('media:my-list-failed', fetchError);
  } finally {
    myListLoading.value = false;
  }
}

/** My list narrowed like the catalog: by the category picked and the name typed. */
const myListFiltered = computed(() => {
  const term = searchQuery.value.trim().toLowerCase();
  return (myListMedia.value ?? []).filter((m) => {
    if (filterCategory.value && m.category !== filterCategory.value) return false;
    const { genre, year, season, format } = apiFilters.value;
    if (genre && !m.genres?.includes(genre)) return false;
    if (year && m.seasonYear !== year) return false;
    if (season && m.seasonName !== season) return false;
    if (format && m.airingFormat !== format) return false;
    if (!term) return true;
    return [m.nameEn, m.nameJa, m.nameRomaji].some((name) => name?.toLowerCase().includes(term));
  });
});
const filteredMedia = computed(() => {
  let list = myListOnly.value ? myListFiltered.value : media.value;

  if (!showHidden.value) {
    const hidden = new Set(hiddenMediaIds.value);
    // An explicitly requested category overrides category hiding, as on search.
    const dropsCategories = hasHiddenCategories.value && !filterCategory.value;
    if (hidden.size > 0 || dropsCategories) {
      list = list.filter(
        (m) => !hidden.has(m.publicId) && !(dropsCategories && m.category && isCategoryHidden(m.category)),
      );
    }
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

const hasHiddenMedia = computed(() => hiddenMediaIds.value.length > 0);
const hasHiddenContent = computed(() => hasHiddenMedia.value || hasHiddenCategories.value);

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
      const raw = await sdk.listMedia({
        cursor: cursor ?? undefined,
        query: searchQuery.value || undefined,
        take: pageSize,
        ...apiFilters.value,
      });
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
  media.value = [...media.value, ...outcome.page.media];
};

const filterOptions = computed(() => {
  const options = initialResponse.value?.options;
  return {
    category: [...allowedFilterTypes],
    genre: options?.genres ?? [],
    year: options?.years.map(String) ?? [],
    season: ['WINTER', 'SPRING', 'SUMMER', 'FALL'].filter((s) => options?.seasons.includes(s)),
    format: options?.formats ?? [],
  };
});
const activeFilters = computed(() => filterKeys.filter((key) => filters.value[key]));

function changeFilter(key: FilterKey, value: string) {
  cancelUrlUpdate();
  const params: MediaBrowseParams = { [key]: value, query: query.value.trim() };
  // Switching categories can invalidate a format or season specific to the previous catalog.
  if (key === 'category' && value) {
    Object.assign(params, { genre: '', year: '', season: '', format: '' });
  }
  updateUrl(params);
}

function clearFilters() {
  cancelUrlUpdate();
  if (!searchQuery.value) query.value = '';
  updateUrl({ category: '', genre: '', year: '', season: '', format: '', query: '' });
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
      <div class="catalog-filters mb-5 mt-3 grid grid-cols-2 gap-3 md:grid-cols-3 md:gap-4">
        <label class="min-w-0">
          <span class="mb-2 block text-sm font-semibold text-ink">{{ t('mediaBrowse.filters.search') }}</span>
          <span class="relative flex items-center">
            <UiBaseIcon :path="mdiMagnify" class="pointer-events-none absolute left-3 text-ink-muted" size="19" />
            <input v-model="query" type="search" data-testid="media-search-input"
              class="catalog-field pl-9 pr-2 md:pl-10 md:pr-3" :placeholder="t('mediaBrowse.filters.placeholder')" />
          </span>
        </label>
        <label v-for="key in filterKeys" :key="key" class="min-w-0">
          <span class="mb-2 block text-sm font-semibold text-ink">{{ t(`mediaBrowse.filters.${key}`) }}</span>
          <span class="relative flex items-center">
            <select :value="filters[key]" :data-testid="`media-${key}-dropdown`"
              :disabled="!filterOptions[key].length && !filters[key]"
              class="catalog-field appearance-none truncate pl-3 pr-9 disabled:opacity-50"
              :class="{ selected: filters[key] }"
              @change="changeFilter(key, ($event.target as HTMLSelectElement).value)">
              <option value="">{{ key === 'category' ? t('searchContainer.categoryAll') : t('mediaBrowse.filters.any') }}</option>
              <option v-if="filters[key] && !filterOptions[key].includes(filters[key])" :value="filters[key]" selected>
                {{ optionLabel(key, filters[key]) }}
              </option>
              <option v-for="value in filterOptions[key]" :key="value" :value="value" :selected="filters[key] === value">{{ optionLabel(key, value) }}</option>
            </select>
            <UiBaseIcon :path="mdiChevronDown" class="pointer-events-none absolute right-2 text-ink-muted" size="19" />
          </span>
        </label>
      </div>
      <div class="mb-5 flex flex-wrap items-center gap-2">
        <button v-for="key in activeFilters" :key="key" type="button" @click="changeFilter(key, '')"
          class="inline-flex max-w-full items-center gap-1 rounded-md bg-brand/15 px-2.5 py-1 text-sm font-semibold text-brand hover:bg-brand/25">
          <span class="truncate">{{ optionLabel(key, filters[key]) }}</span>
          <UiBaseIcon :path="mdiClose" size="15" w="w-4" h="h-4" />
        </button>
        <button v-if="activeFilters.length || searchQuery" type="button" class="px-2 text-sm text-ink-muted hover:text-ink"
          @click="clearFilters">{{ t('mediaBrowse.filters.clear') }}</button>
        <button v-if="hasHiddenContent" type="button" class="inline-flex items-center gap-1 text-sm text-ink-muted hover:text-ink"
          :aria-pressed="showHidden" @click="showHidden = !showHidden">
          <UiBaseIcon :path="mdiEyeOff" size="16" />
          {{ showHidden ? t('mediaBrowse.hideHiddenMedia') : t('mediaBrowse.showHiddenMedia') }}
        </button>
        <button
          v-if="!user.isLoggedIn || (vocabEnabled && !vocabHasProfile)"
          data-testid="media-coverage-hook"
          type="button"
          @click="openCoverageSetup"
          :title="t('mediaBrowse.coverageHookTitle')"
          class="inline-flex items-center gap-1.5 text-sm text-ink-muted transition-colors hover:text-ink"
        >
          <UiBaseIcon :path="mdiBookCheckOutline" size="16" />
          {{ t('mediaBrowse.coverageHookCta') }}
        </button>
        <button
          v-if="vocabEnabled && vocabHasProfile"
          type="button"
          data-testid="media-sort-coverage-button"
          class="ml-2 inline-flex h-10 items-center gap-1.5 rounded-lg border px-3 text-sm font-medium transition-colors"
          :class="
            sortByCoverage
              ? 'border-brand/70 bg-brand/10 text-brand'
              : 'border-hairline bg-button-primary-main text-ink-muted hover:bg-button-primary-hover hover:text-ink'
          "
          :aria-pressed="sortByCoverage"
          @click="sortByCoverage = !sortByCoverage"
        >
          <UiBaseIcon :path="mdiSortDescending" w="w-4" h="h-4" size="16" />
          <span>{{ t('mediaBrowse.sortByCoverage') }}</span>
        </button>
        <button
          v-if="trackerConnected"
          type="button"
          data-testid="media-my-list-button"
          class="ml-2 inline-flex h-10 items-center gap-1.5 rounded-lg border px-3 text-sm font-medium transition-colors"
          :class="
            myListOnly
              ? 'border-brand/70 bg-brand/10 text-brand'
              : 'border-hairline bg-button-primary-main text-ink-muted hover:bg-button-primary-hover hover:text-ink'
          "
          :aria-pressed="myListOnly"
          :aria-busy="myListLoading"
          @click="toggleMyList"
        >
          <UiBaseIcon :path="mdiPlaylistCheck" w="w-4" h="h-4" size="16" />
          <span>{{ t('mediaBrowse.myList') }}</span>
        </button>
        <div class="ml-auto flex gap-1 rounded-lg bg-surface-lift p-1">
          <button v-for="view in (['grid', 'list'] as const)" :key="view" type="button"
            :data-testid="`${view}-view-button`" :aria-label="t(`mediaBrowse.filters.${view}`)"
            :aria-pressed="currentView === view" class="flex size-8 items-center justify-center rounded-md"
            :class="currentView === view ? 'bg-brand/15 text-brand' : 'text-ink-muted hover:text-ink'"
            @click="view === 'grid' ? setGridView() : setListView()">
            <UiBaseIcon :path="view === 'grid' ? mdiGrid : mdiFormatListBulletedSquare" size="20" />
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
        class="mt-6 flex flex-wrap justify-center gap-x-4 gap-y-2 text-xs text-white/35"
      >
        <NuxtLink
          v-for="cat in categoryLinks"
          :key="cat.key || 'all'"
          :to="cat.to"
          :class="filterCategory === cat.key ? 'text-white/70 underline' : 'hover:text-white/60 transition-colors'"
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

<style scoped>
@media (min-width: 1100px) {
  .catalog-filters {
    grid-template-columns: minmax(0, 1.65fr) repeat(2, minmax(0, 1.1fr)) minmax(0, .85fr) repeat(2, minmax(0, 1fr));
  }
}

.catalog-field {
  @apply h-11 w-full min-w-0 rounded-lg border border-hairline bg-surface-lift text-sm text-ink-muted shadow-sm transition-colors;
}

.catalog-field:focus-visible {
  @apply border-brand outline-none ring-2 ring-brand/25;
}

.catalog-field.selected, input.catalog-field {
  @apply text-ink;
}

select.catalog-field {
  cursor: pointer;
  color-scheme: dark;
}

.catalog-field:hover:not(:disabled) {
  @apply border-brand/50;
}
</style>
