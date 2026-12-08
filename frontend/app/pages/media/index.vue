<script setup lang="ts">
import {
  mdiGrid,
  mdiFormatListBulletedSquare,
  mdiArrowRight,
  mdiChevronRight,
  mdiChevronDown,
  mdiChevronUp,
  mdiInformationOutline,
  mdiPencilOutline,
  mdiEyeOff,
  mdiPlus,
  mdiBookCheckOutline,
  mdiSortDescending,
  mdiOpenInNew,
} from '@mdi/js';
import { useTimeoutFn } from '@vueuse/core';
import type { Category, Media } from '@brigadasos/nadeshiko-sdk';
import { isSmartSearchFilterAllowed } from '@brigadasos/nadeshiko-shared/smartSearchAccess';
import { userStore } from '@/stores/auth';
import { useVocabulary } from '~/composables/useVocabulary';
import { handleApiError } from '~/utils/apiError';
import { DEFAULT_OG_IMAGE_PATH } from '~/utils/metaTags';
import { reportError } from '~/utils/reportError';
import { mediaBrowsePath } from '~/utils/routes';

const { t } = useI18n();
const { formatNumber } = useFormat();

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
const { mediaName, language } = useMediaName();
const { hiddenMediaIds } = useHiddenMedia();
const { isCategoryHidden, hasHiddenCategories } = useHiddenCategories();
const user = userStore();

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

const secondaryMediaNames = (mediaInfo: Media) => {
  const namesByLanguage: Record<string, string> = {
    ENGLISH: mediaInfo?.nameEn || '',
    JAPANESE: mediaInfo?.nameJa || '',
    ROMAJI: mediaInfo?.nameRomaji || '',
  };

  const order = ['ENGLISH', 'JAPANESE', 'ROMAJI'];
  const secondary = order
    .filter((lang) => lang !== language.value)
    .map((lang) => namesByLanguage[lang])
    .filter(Boolean);

  return secondary.join(' - ');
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

const filterCategoryLabel = computed(() => {
  switch (filterCategory.value) {
    case 'ANIME':
      return t('searchContainer.categoryAnime');
    case 'JDRAMA':
      return t('searchContainer.categoryLiveaction');
    case 'YOUTUBE':
      return t('searchContainer.categoryYoutube');
    case 'AUDIOBOOK':
      return t('searchContainer.categoryAudiobook');
    default:
      return t('searchContainer.categoryAll');
  }
});

type MediaBrowseParams = {
  view?: unknown;
  query?: unknown;
  category?: unknown;
};

const buildQueryParams = (params: MediaBrowseParams = {}) => {
  const nextView = normalizeView(params.view ?? currentView.value);
  const nextQuery = normalizeQuery(params.query ?? searchQuery.value);
  const nextCategory = normalizeCategory(params.category ?? filterCategory.value);

  return {
    view: nextView,
    query: nextQuery || undefined,
    category: nextCategory || undefined,
  };
};

// Crawlers do not scroll; a real next-page link also supports readers without JS.
// Use the initial response's opaque cursor, not appended pagination state or a guessed
// backend cursor format. Hide the link after scrolling appends a page.
// canonical.ts preserves cursor so catalogue pages have distinct canonical URLs.
const nextPageLink = computed(() => {
  const cursor = initialResponse.value?.cursor;
  if (!cursor) return null;
  return localePath({ path: '/media', query: { ...buildQueryParams(), cursor } });
});

const updateUrl = async (params: MediaBrowseParams = {}) => {
  const nextQuery = buildQueryParams(params);
  await router.push({ query: nextQuery });
};

const media = ref<Media[]>([]);
const { hasMore, loadingMore, loadMore: fetchNextPage, seed: seedPagination } = useCursorPagination();

const {
  overview: vocabOverview,
  loading: vocabLoading,
  isEnabled: vocabEnabled,
  hasProfile: vocabHasProfile,
  mediaComprehension,
  paywallPrompt,
  loadOverview: loadVocabOverview,
  loadMediaComprehension,
  setComprehensionFilter,
} = useVocabulary();

const requestFetch =
  typeof useRequestFetch === 'function' ? useRequestFetch() : typeof $fetch === 'function' ? $fetch : null;

const {
  data: initialResponse,
  pending,
  error,
  refresh,
} = await useAsyncData(
  () => `search-media-${searchQuery.value}-${filterCategory.value}-${pageCursor.value ?? 'first'}`,
  async () => {
    const raw = await sdk.listMedia({
      query: searchQuery.value || undefined,
      take: pageSize,
      category: filterCategory.value || undefined,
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
      media: list,
      hasMore: raw?.pagination?.hasMore ?? false,
      cursor: raw?.pagination?.cursor ?? null,
      ssrOverview,
      ssrMediaComp,
    };
  },
  {
    watch: [searchQuery, filterCategory, pageCursor],
    server: true,
    lazy: false,
    default: () => ({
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
const expandedDescriptions = ref<Record<string, boolean>>({});

function toggleDescription(publicId: string) {
  expandedDescriptions.value = {
    ...expandedDescriptions.value,
    [publicId]: !expandedDescriptions.value[publicId],
  };
}

function isMediaStatsLoading(publicId: string): boolean {
  if (!user.isLoggedIn) return false;
  if (mediaComprehension.value[publicId]) return false;
  return vocabLoading.value || (vocabEnabled.value && vocabHasProfile.value);
}

function categoryLabel(category: string | undefined): string {
  switch (category) {
    case 'ANIME':
      return t('searchContainer.categoryAnime');
    case 'JDRAMA':
      return t('searchContainer.categoryLiveaction');
    case 'YOUTUBE':
      return t('searchContainer.categoryYoutube');
    case 'AUDIOBOOK':
      return t('searchContainer.categoryAudiobook');
    default:
      return t('searchContainer.categoryAnime');
  }
}

function mediaReleaseLabel(mediaInfo: Media): string | null {
  if (mediaInfo.seasonYear) return String(mediaInfo.seasonYear);
  if (mediaInfo.startDate) return mediaInfo.startDate.slice(0, 4);
  return null;
}

function difficultyTier(avgDifficulty: number | null | undefined): { key: string; colorClass: string } | null {
  if (avgDifficulty === null || avgDifficulty === undefined) return null;
  if (avgDifficulty < 1400) return { key: 'beginner', colorClass: 'text-emerald-400' };
  if (avgDifficulty < 1850) return { key: 'easy', colorClass: 'text-teal-400' };
  if (avgDifficulty < 2300) return { key: 'intermediate', colorClass: 'text-amber-400' };
  if (avgDifficulty < 2750) return { key: 'hard', colorClass: 'text-orange-400' };
  return { key: 'expert', colorClass: 'text-rose-400' };
}

async function openMediaComprehension(mediaInfo: Media, targetLevel: 0 | 1 | 2) {
  trackMediaSelected(mediaInfo, `list-i${targetLevel}`);
  if (!user.isLoggedIn) {
    useLoginModal().openLoginModal('smart_search');
  } else if (
    isSmartSearchFilterAllowed(vocabOverview.value?.access, targetLevel) ||
    vocabOverview.value?.quota?.remaining !== 0
  ) {
    paywallPrompt.value = null;
    setComprehensionFilter(targetLevel, 'exact');
  } else {
    usePostHog()?.capture('smart_search_upgrade_clicked', { level: targetLevel, source: `media-list-i${targetLevel}` });
    paywallPrompt.value = { reason: 'upgrade', level: targetLevel };
  }
  await router.push(localePath(mediaBrowsePath(mediaInfo)));
}

function remainingSentenceCount(comp: { totalRated: number; i0Count: number; i1Count: number; i2Count?: number }): number {
  return Math.max(0, comp.totalRated - comp.i0Count - comp.i1Count - (comp.i2Count ?? 0));
}

function remainingSentencePct(comp: { knownSentencePct: number; i1SentencePct: number; i2SentencePct?: number }): number {
  return Math.max(0, 100 - comp.knownSentencePct - comp.i1SentencePct - (comp.i2SentencePct ?? 0));
}

function hasFooterLinks(mediaInfo: Media): boolean {
  const ext = mediaInfo.externalIds;
  return Boolean(
    user.isAdmin ||
      ext?.anilist ||
      ext?.mal ||
      ext?.tmdb ||
      ext?.imdb ||
      ext?.youtube ||
      ext?.asin,
  );
}

const filteredMedia = computed(() => {
  let list = media.value;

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
      if (pctB !== pctA) return pctB - pctA;
      return (sb?.i1Count ?? 0) - (sa?.i1Count ?? 0);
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
const { start: scheduleUrlUpdate } = useTimeoutFn(
  (value: string) => {
    updateUrl({ query: value.trim() });
  },
  300,
  { immediate: false },
);

watch(query, (value) => {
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
        category: filterCategory.value || undefined,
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

const handleFilterChange = (category: string) => {
  updateUrl({ category });
};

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

watch([searchQuery, filterCategory], () => {
  scrollToTop();
});

onMounted(async () => {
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
  <div class="nd-page-narrow min-h-screen px-4 md:px-0 pb-6">
      <div class="inline-flex justify-between items-center w-full mb-3">
        <h1 class="text-[2.5rem] font-extrabold dark:text-white pl-4 leading-tight relative before:content-[''] before:absolute before:left-0 before:top-1 before:bottom-1 before:w-1 before:bg-button-accent-main before:rounded-sm">
          {{ $t('animeList.fullListTitle') }}
        </h1>
      </div>
      <input
        v-model="query"
        data-testid="media-search-input"
        class="nd-input mb-4 h-12 text-base"
        :placeholder="$t('searchpage.main.labels.searchmain')"
      />
      <div class="flex items-center mb-4">
        <SearchDropdownContainer class="" dropdownId="nd-dropdown-with-header" teleport>
          <template #default>
            <!-- A dedicated test ID avoids matching a header dropdown by position. -->
            <SearchDropdownMainButton dropdownId="nd-dropdown-with-header" testId="media-category-dropdown">
              {{ filterCategoryLabel }}
            </SearchDropdownMainButton>
          </template>
          <template #content>
            <SearchDropdownContent>
              <SearchDropdownItem
                :text="$t('searchContainer.categoryAll')"
                @click="handleFilterChange('')"
                :selected="filterCategory === ''"
              />
              <SearchDropdownItem
                :text="$t('searchContainer.categoryAnime')"
                @click="handleFilterChange('ANIME')"
                :selected="filterCategory === 'ANIME'"
              />
              <SearchDropdownItem
                :text="$t('searchContainer.categoryLiveaction')"
                @click="handleFilterChange('JDRAMA')"
                :selected="filterCategory === 'JDRAMA'"
              />
              <SearchDropdownItem
                :text="$t('searchContainer.categoryYoutube')"
                @click="handleFilterChange('YOUTUBE')"
                :selected="filterCategory === 'YOUTUBE'"
              />
              <SearchDropdownItem
                :text="$t('searchContainer.categoryAudiobook')"
                @click="handleFilterChange('AUDIOBOOK')"
                :selected="filterCategory === 'AUDIOBOOK'"
              />
              <div v-if="hasHiddenContent" class="nd-menu-divider"></div>
              <SearchDropdownItem
                v-if="hasHiddenContent"
                :text="showHidden ? $t('mediaBrowse.hideHiddenMedia') : $t('mediaBrowse.showHiddenMedia')"
                :iconPath="mdiEyeOff"
                @click="showHidden = !showHidden"
                :selected="showHidden"
              />
            </SearchDropdownContent>
          </template>
        </SearchDropdownContainer>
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
        <div class="ml-auto gap-2 flex">
          <UiButtonPrimaryAction data-testid="grid-view-button" @click="setGridView">
            <UiBaseIcon :path="mdiGrid" />
          </UiButtonPrimaryAction>
          <UiButtonPrimaryAction data-testid="list-view-button" @click="setListView">
            <UiBaseIcon :path="mdiFormatListBulletedSquare" />
          </UiButtonPrimaryAction>
        </div>
      </div>
      <div
        v-if="vocabEnabled && !vocabHasProfile"
        data-testid="media-coverage-hook"
        class="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-hairline bg-button-primary-main px-4 py-3 text-sm"
      >
        <div class="flex items-center gap-2.5 text-ink">
          <UiBaseIcon :path="mdiBookCheckOutline" w="w-4" h="h-4" size="18" class="shrink-0 text-ink-muted" />
          <span>{{ t('mediaBrowse.coverageHookTitle') }}</span>
        </div>
        <NuxtLink
          :to="localePath('/user/vocabulary')"
          class="nd-btn-accent inline-flex h-8 shrink-0 items-center px-3 text-xs font-semibold"
        >
          {{ t('mediaBrowse.coverageHookCta') }}
        </NuxtLink>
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
        v-else-if="!loading && filteredMedia.length === 0"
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
              :to="localePath(mediaBrowsePath(mediaInfo))"
              @click="trackMediaSelected(mediaInfo, 'grid')"
            >
              <MediaCover
                :media="mediaInfo"
                :alt="mediaName(mediaInfo) || mediaInfo.nameEn || mediaInfo.nameRomaji || mediaInfo.nameJa || 'Media cover image'"
              />
            </NuxtLink>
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
              {{ mediaInfo.segmentCount }} {{ $t('animeList.sentenceCount') }}
            </h3>
            <h3 class="text-sm text-center font-medium dark:text-gray-300">
              <MediaCountLabel :media="mediaInfo" />
            </h3>
            <div
              v-if="mediaComprehension[mediaInfo.publicId]?.totalRated"
              class="mt-1 flex flex-col items-center gap-1 w-full max-w-[140px]"
            >
              <p class="text-xs text-ink-muted tabular-nums">
                <span
                  class="font-medium"
                  :class="mediaComprehension[mediaInfo.publicId]!.knownWordPct >= 80 ? 'text-emerald-400' : 'text-ink'"
                >
                  {{ mediaComprehension[mediaInfo.publicId]!.knownWordPct }}%
                </span>
                <template v-if="mediaComprehension[mediaInfo.publicId]!.i1Count > 0">
                  <span> · </span>
                  <span class="text-sky-400">
                    {{ formatNumber(mediaComprehension[mediaInfo.publicId]!.i1Count) }} i+1
                  </span>
                </template>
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
          <article
            class="rounded-2xl border border-hairline bg-card-background p-4 sm:p-5 flex flex-col gap-3.5"
          >
            <!-- Top row: Left (poster + title + stacked stats) | Right (Vocabulary coverage + Sentence breakdown) -->
            <div class="flex flex-col lg:flex-row gap-5 lg:gap-6">
              <!-- Left / Center block -->
              <div class="flex-1 min-w-0 flex flex-col sm:flex-row gap-4 sm:gap-5">
                <NuxtLink
                  :to="localePath(mediaBrowsePath(mediaInfo))"
                  class="relative block w-28 sm:w-32 aspect-[2/3] shrink-0 self-start overflow-hidden rounded-lg bg-surface-lift ring-1 ring-white/10"
                  @click="trackMediaSelected(mediaInfo, 'list')"
                >
                  <MediaCover
                    :media="mediaInfo"
                    :alt="`Cover image for ${mediaName(mediaInfo) || mediaInfo.nameEn || mediaInfo.nameRomaji || mediaInfo.nameJa || 'media'}`"
                  />
                </NuxtLink>

                <div class="flex-1 min-w-0 flex flex-col">
                  <div>
                    <!-- Eyebrow metadata: Live Action · 2023 · Movie -->
                    <div class="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-ink-muted tabular-nums">
                      <span class="font-medium">{{ categoryLabel(mediaInfo.category) }}</span>
                      <template v-if="mediaReleaseLabel(mediaInfo)">
                        <span class="text-ink-faint">·</span>
                        <span>{{ mediaReleaseLabel(mediaInfo) }}</span>
                      </template>
                      <span class="text-ink-faint">·</span>
                      <span><MediaCountLabel :media="mediaInfo" /></span>
                      <template v-if="difficultyTier(mediaInfo.avgDifficulty ?? mediaComprehension[mediaInfo.publicId]?.avgDifficulty)">
                        <span class="text-ink-faint">·</span>
                        <span
                          :title="t('mediaBrowse.stats.difficulty')"
                          class="font-semibold"
                          :class="difficultyTier(mediaInfo.avgDifficulty ?? mediaComprehension[mediaInfo.publicId]?.avgDifficulty)!.colorClass"
                        >
                          {{ t(`mediaBrowse.difficulty.${difficultyTier(mediaInfo.avgDifficulty ?? mediaComprehension[mediaInfo.publicId]?.avgDifficulty)!.key}`) }}
                        </span>
                      </template>
                    </div>

                    <!-- Title -->
                    <NuxtLink
                      :to="localePath(mediaBrowsePath(mediaInfo))"
                      class="mt-1 block text-lg sm:text-xl font-bold tracking-tight text-ink hover:text-brand transition-colors leading-tight"
                      @click="trackMediaSelected(mediaInfo, 'list')"
                    >
                      <span lang="ja" data-testid="media-card-title">{{ mediaName(mediaInfo) }}</span>
                    </NuxtLink>

                    <!-- Secondary names & Studio -->
                    <p
                      v-if="secondaryMediaNames(mediaInfo) || mediaInfo.studio"
                      lang="ja"
                      class="mt-1 text-xs text-ink-muted truncate"
                    >
                      <span>{{ secondaryMediaNames(mediaInfo) }}</span>
                      <template v-if="secondaryMediaNames(mediaInfo) && mediaInfo.studio">
                        <span class="text-ink-faint"> · </span>
                      </template>
                      <span v-if="mediaInfo.studio" class="font-medium text-ink-muted">{{ mediaInfo.studio }}</span>
                    </p>
                  </div>

                  <!-- 2-row stacked stats grid -->
                  <div class="mt-3 border-t border-hairline pt-3 grid grid-cols-2 sm:grid-cols-3 gap-x-5 gap-y-2.5 tabular-nums">
                    <div class="flex flex-col">
                      <span class="text-[15px] font-semibold text-ink leading-tight">
                        {{ formatNumber(mediaInfo.segmentCount) }}
                      </span>
                      <span class="mt-0.5 text-[11px] text-ink-muted">{{ t('mediaBrowse.stats.sentences') }}</span>
                    </div>

                    <div class="flex flex-col">
                      <span
                        v-if="mediaInfo.wordCount ?? mediaComprehension[mediaInfo.publicId]?.wordCount"
                        class="text-[15px] font-semibold text-ink leading-tight"
                      >
                        {{ formatNumber((mediaInfo.wordCount ?? mediaComprehension[mediaInfo.publicId]?.wordCount)!) }}
                      </span>
                      <span v-else class="text-[15px] font-semibold text-ink-faint leading-tight">—</span>
                      <span class="mt-0.5 text-[11px] text-ink-muted">{{ t('mediaBrowse.stats.wordCount') }}</span>
                    </div>

                    <div class="flex flex-col">
                      <span
                        v-if="mediaInfo.uniqueWordCount ?? mediaComprehension[mediaInfo.publicId]?.uniqueWordCount"
                        class="text-[15px] font-semibold text-ink leading-tight"
                      >
                        {{ formatNumber((mediaInfo.uniqueWordCount ?? mediaComprehension[mediaInfo.publicId]?.uniqueWordCount)!) }}
                      </span>
                      <span v-else class="text-[15px] font-semibold text-ink-faint leading-tight">—</span>
                      <span class="mt-0.5 text-[11px] text-ink-muted">{{ t('mediaBrowse.stats.uniqueWords') }}</span>
                    </div>

                    <div class="flex flex-col">
                      <span
                        v-if="mediaInfo.characterCount ?? mediaComprehension[mediaInfo.publicId]?.characterCount"
                        class="text-[15px] font-semibold text-ink leading-tight"
                      >
                        {{ formatNumber((mediaInfo.characterCount ?? mediaComprehension[mediaInfo.publicId]?.characterCount)!) }}
                      </span>
                      <span v-else class="text-[15px] font-semibold text-ink-faint leading-tight">—</span>
                      <span class="mt-0.5 text-[11px] text-ink-muted">{{ t('mediaBrowse.stats.characterCount') }}</span>
                    </div>

                    <div class="flex flex-col">
                      <span
                        v-if="mediaInfo.avgSentenceLength ?? mediaComprehension[mediaInfo.publicId]?.avgSentenceLength"
                        class="text-[15px] font-semibold text-ink leading-tight"
                      >
                        {{ mediaInfo.avgSentenceLength ?? mediaComprehension[mediaInfo.publicId]?.avgSentenceLength }}
                        {{ t('mediaBrowse.stats.charsUnit') }}
                      </span>
                      <span v-else class="text-[15px] font-semibold text-ink-faint leading-tight">—</span>
                      <span class="mt-0.5 text-[11px] text-ink-muted">{{ t('mediaBrowse.stats.avgSentence') }}</span>
                    </div>
                  </div>
                </div>
              </div>

              <!-- Right column: Vocabulary coverage + Sentence breakdown -->
              <div
                v-if="mediaComprehension[mediaInfo.publicId]?.totalRated || isMediaStatsLoading(mediaInfo.publicId)"
                class="lg:w-72 shrink-0 border-t lg:border-t-0 lg:border-l border-hairline pt-3.5 lg:pt-0 lg:pl-6 flex flex-col justify-between gap-4 tabular-nums"
              >
                <!-- Vocabulary coverage -->
                <div class="flex flex-col gap-2">
                  <div class="flex items-center gap-1.5">
                    <span class="text-xs font-semibold text-ink">{{ t('mediaBrowse.stats.vocabularyCoverage') }}</span>
                    <span :title="t('mediaBrowse.stats.coverageTooltip')" class="text-ink-faint hover:text-ink-muted cursor-help transition-colors">
                      <UiBaseIcon :path="mdiInformationOutline" w="w-3.5" h="h-3.5" size="14" />
                    </span>
                  </div>

                  <template v-if="mediaComprehension[mediaInfo.publicId]?.totalRated">
                    <div class="flex flex-col gap-1">
                      <div class="flex items-baseline justify-between text-xs">
                        <span class="text-ink-muted">{{ t('mediaBrowse.stats.allWords') }}</span>
                        <span class="font-semibold text-ink">{{ mediaComprehension[mediaInfo.publicId]!.knownWordPct }}%</span>
                      </div>
                      <div class="h-1.5 w-full overflow-hidden rounded-full bg-surface-lift">
                        <div
                          class="h-full rounded-full bg-emerald-400/70 transition-all"
                          :style="{ width: `${Math.min(100, mediaComprehension[mediaInfo.publicId]!.knownWordPct)}%` }"
                        />
                      </div>
                    </div>

                    <div
                      v-if="mediaComprehension[mediaInfo.publicId]!.uniqueWordPct !== undefined"
                      class="flex flex-col gap-1"
                    >
                      <div class="flex items-baseline justify-between text-xs">
                        <span class="text-ink-muted">{{ t('mediaBrowse.stats.uniqueWords') }}</span>
                        <span class="font-semibold text-ink">{{ mediaComprehension[mediaInfo.publicId]!.uniqueWordPct }}%</span>
                      </div>
                      <div class="h-1.5 w-full overflow-hidden rounded-full bg-surface-lift">
                        <div
                          class="h-full rounded-full bg-emerald-400/70 transition-all"
                          :style="{ width: `${Math.min(100, mediaComprehension[mediaInfo.publicId]!.uniqueWordPct!)}%` }"
                        />
                      </div>
                    </div>
                  </template>
                  <template v-else>
                    <div class="h-5 w-full rounded bg-surface-lift animate-pulse" />
                    <div class="h-5 w-full rounded bg-surface-lift animate-pulse" />
                  </template>
                </div>

                <!-- Sentence breakdown -->
                <div class="flex flex-col gap-2">
                  <div class="flex items-center justify-between gap-2">
                    <div class="flex items-center gap-1.5">
                      <span class="text-xs font-semibold text-ink">{{ t('mediaBrowse.stats.sentenceBreakdown') }}</span>
                      <span :title="t('mediaBrowse.stats.breakdownTooltip')" class="text-ink-faint hover:text-ink-muted cursor-help transition-colors">
                        <UiBaseIcon :path="mdiInformationOutline" w="w-3.5" h="h-3.5" size="14" />
                      </span>
                    </div>
                    <span
                      v-if="mediaComprehension[mediaInfo.publicId]?.totalRated"
                      data-testid="media-list-rated-total"
                      class="text-[11px] text-ink-muted"
                    >
                      {{ t('mediaBrowse.stats.ratedSentences', { count: formatNumber(mediaComprehension[mediaInfo.publicId]!.totalRated) }) }}
                    </span>
                  </div>

                  <template v-if="mediaComprehension[mediaInfo.publicId]?.totalRated">
                    <!-- 4-segment stacked bar (emerald i+0 | sky i+1 | amber i+2 | neutral 3+) -->
                    <div class="flex h-5 w-full gap-0.5 overflow-hidden rounded-md text-[11px] font-semibold">
                      <div
                        v-if="mediaComprehension[mediaInfo.publicId]!.knownSentencePct > 0"
                        :title="`${t('mediaBrowse.stats.i0Sentences')}: ${formatNumber(mediaComprehension[mediaInfo.publicId]!.i0Count)} (${mediaComprehension[mediaInfo.publicId]!.knownSentencePct}%)`"
                        class="flex min-w-[3px] items-center justify-center bg-emerald-500/65 text-white transition-all first:rounded-l-md last:rounded-r-md"
                        :style="{ width: `${mediaComprehension[mediaInfo.publicId]!.knownSentencePct}%` }"
                      >
                        <span v-if="mediaComprehension[mediaInfo.publicId]!.knownSentencePct >= 10">
                          {{ mediaComprehension[mediaInfo.publicId]!.knownSentencePct }}%
                        </span>
                      </div>
                      <div
                        v-if="mediaComprehension[mediaInfo.publicId]!.i1SentencePct > 0"
                        :title="`${t('mediaBrowse.stats.i1Sentences')}: ${formatNumber(mediaComprehension[mediaInfo.publicId]!.i1Count)} (${mediaComprehension[mediaInfo.publicId]!.i1SentencePct}%)`"
                        class="flex min-w-[3px] items-center justify-center bg-sky-500/65 text-white transition-all first:rounded-l-md last:rounded-r-md"
                        :style="{ width: `${mediaComprehension[mediaInfo.publicId]!.i1SentencePct}%` }"
                      >
                        <span v-if="mediaComprehension[mediaInfo.publicId]!.i1SentencePct >= 10">
                          {{ mediaComprehension[mediaInfo.publicId]!.i1SentencePct }}%
                        </span>
                      </div>
                      <div
                        v-if="(mediaComprehension[mediaInfo.publicId]!.i2SentencePct ?? 0) > 0"
                        :title="`${t('mediaBrowse.stats.i2Sentences')}: ${formatNumber(mediaComprehension[mediaInfo.publicId]!.i2Count ?? 0)} (${mediaComprehension[mediaInfo.publicId]!.i2SentencePct}%)`"
                        class="flex min-w-[3px] items-center justify-center bg-amber-500/65 text-white transition-all first:rounded-l-md last:rounded-r-md"
                        :style="{ width: `${mediaComprehension[mediaInfo.publicId]!.i2SentencePct!}%` }"
                      >
                        <span v-if="mediaComprehension[mediaInfo.publicId]!.i2SentencePct! >= 10">
                          {{ mediaComprehension[mediaInfo.publicId]!.i2SentencePct }}%
                        </span>
                      </div>
                      <div
                        v-if="remainingSentencePct(mediaComprehension[mediaInfo.publicId]!) > 0"
                        :title="`${t('mediaBrowse.stats.i3PlusSentences')}: ${formatNumber(remainingSentenceCount(mediaComprehension[mediaInfo.publicId]!))} (${remainingSentencePct(mediaComprehension[mediaInfo.publicId]!)}%)`"
                        class="flex min-w-[3px] items-center justify-center bg-neutral-500/35 text-ink transition-all first:rounded-l-md last:rounded-r-md"
                        :style="{ width: `${remainingSentencePct(mediaComprehension[mediaInfo.publicId]!)}%` }"
                      >
                        <span v-if="remainingSentencePct(mediaComprehension[mediaInfo.publicId]!) >= 12">
                          {{ remainingSentencePct(mediaComprehension[mediaInfo.publicId]!) }}%
                        </span>
                      </div>
                    </div>

                    <!-- Breakdown legend rows (clickable i+0..i+2 + static 3+) -->
                    <div class="flex flex-col gap-0.5 text-xs">
                      <button
                        type="button"
                        data-testid="media-list-i0-cta"
                        :title="t('mediaBrowse.stats.i0Tooltip')"
                        class="group -mx-1.5 flex items-center justify-between rounded-md px-1.5 py-1 text-left transition-colors hover:bg-surface-hover"
                        @click="openMediaComprehension(mediaInfo, 0)"
                      >
                        <span class="inline-flex items-center gap-2 text-ink-muted group-hover:text-ink transition-colors">
                          <span class="size-2 rounded-full bg-emerald-300/85" />
                          <span>{{ t('mediaBrowse.stats.i0Sentences') }}</span>
                        </span>
                        <span class="inline-flex items-center gap-2">
                          <span class="font-semibold text-emerald-300">
                            {{ formatNumber(mediaComprehension[mediaInfo.publicId]!.i0Count) }}
                          </span>
                          <span class="w-8 text-right text-[11px] text-ink-muted">
                            {{ mediaComprehension[mediaInfo.publicId]!.knownSentencePct }}%
                          </span>
                          <UiBaseIcon
                            :path="mdiChevronRight"
                            w="w-3.5"
                            h="h-3.5"
                            size="14"
                            class="text-ink-faint group-hover:text-ink group-hover:translate-x-0.5 transition-all"
                          />
                        </span>
                      </button>

                      <button
                        type="button"
                        data-testid="media-list-i1-cta"
                        :title="t('mediaBrowse.stats.i1Tooltip')"
                        class="group -mx-1.5 flex items-center justify-between rounded-md px-1.5 py-1 text-left transition-colors hover:bg-surface-hover"
                        @click="openMediaComprehension(mediaInfo, 1)"
                      >
                        <span class="inline-flex items-center gap-2 text-ink-muted group-hover:text-ink transition-colors">
                          <span class="size-2 rounded-full bg-sky-300/85" />
                          <span>{{ t('mediaBrowse.stats.i1Sentences') }}</span>
                        </span>
                        <span class="inline-flex items-center gap-2">
                          <span class="font-semibold text-sky-300">
                            {{ formatNumber(mediaComprehension[mediaInfo.publicId]!.i1Count) }}
                          </span>
                          <span class="w-8 text-right text-[11px] text-ink-muted">
                            {{ mediaComprehension[mediaInfo.publicId]!.i1SentencePct }}%
                          </span>
                          <UiBaseIcon
                            :path="mdiChevronRight"
                            w="w-3.5"
                            h="h-3.5"
                            size="14"
                            class="text-ink-faint group-hover:text-ink group-hover:translate-x-0.5 transition-all"
                          />
                        </span>
                      </button>

                      <button
                        v-if="mediaComprehension[mediaInfo.publicId]!.i2Count !== undefined"
                        type="button"
                        data-testid="media-list-i2-cta"
                        :title="t('mediaBrowse.stats.i2Tooltip')"
                        class="group -mx-1.5 flex items-center justify-between rounded-md px-1.5 py-1 text-left transition-colors hover:bg-surface-hover"
                        @click="openMediaComprehension(mediaInfo, 2)"
                      >
                        <span class="inline-flex items-center gap-2 text-ink-muted group-hover:text-ink transition-colors">
                          <span class="size-2 rounded-full bg-amber-300/85" />
                          <span>{{ t('mediaBrowse.stats.i2Sentences') }}</span>
                        </span>
                        <span class="inline-flex items-center gap-2">
                          <span class="font-semibold text-amber-300">
                            {{ formatNumber(mediaComprehension[mediaInfo.publicId]!.i2Count!) }}
                          </span>
                          <span class="w-8 text-right text-[11px] text-ink-muted">
                            {{ mediaComprehension[mediaInfo.publicId]!.i2SentencePct ?? 0 }}%
                          </span>
                          <UiBaseIcon
                            :path="mdiChevronRight"
                            w="w-3.5"
                            h="h-3.5"
                            size="14"
                            class="text-ink-faint group-hover:text-ink group-hover:translate-x-0.5 transition-all"
                          />
                        </span>
                      </button>

                      <div
                        data-testid="media-list-i3plus-row"
                        class="-mx-1.5 flex items-center justify-between px-1.5 py-1"
                      >
                        <span class="inline-flex items-center gap-2 text-ink-muted">
                          <span class="size-2 rounded-full bg-neutral-400/70" />
                          <span>{{ t('mediaBrowse.stats.i3PlusSentences') }}</span>
                        </span>
                        <span class="inline-flex items-center gap-2">
                          <span class="font-medium text-ink">
                            {{ formatNumber(remainingSentenceCount(mediaComprehension[mediaInfo.publicId]!)) }}
                          </span>
                          <span class="w-8 text-right text-[11px] text-ink-muted">
                            {{ remainingSentencePct(mediaComprehension[mediaInfo.publicId]!) }}%
                          </span>
                          <span class="w-3.5" aria-hidden="true" />
                        </span>
                      </div>
                    </div>
                  </template>
                  <template v-else>
                    <div class="h-5 w-full rounded-md bg-surface-lift animate-pulse" />
                    <div class="h-3.5 w-full rounded bg-surface-lift animate-pulse" />
                    <div class="h-3.5 w-full rounded bg-surface-lift animate-pulse" />
                  </template>
                </div>
              </div>
            </div>

            <!-- Middle section: Synopsis + Genres -->
            <div
              v-if="mediaInfo.description || (mediaInfo.genres && mediaInfo.genres.length > 0)"
              class="border-t border-hairline pt-3 flex flex-col gap-2"
            >
              <template v-if="mediaInfo.description">
                <div class="flex items-center justify-between gap-2">
                  <span class="text-xs font-semibold text-ink">{{ t('mediaBrowse.stats.synopsis') }}</span>
                  <button
                    v-if="mediaInfo.description.length > 160"
                    type="button"
                    class="inline-flex items-center gap-1 text-xs font-medium text-ink-muted hover:text-ink transition-colors"
                    @click.stop="toggleDescription(mediaInfo.publicId)"
                  >
                    <span>{{ expandedDescriptions[mediaInfo.publicId] ? t('mediaBrowse.stats.viewLess') : t('mediaBrowse.stats.viewMore') }}</span>
                    <UiBaseIcon
                      :path="expandedDescriptions[mediaInfo.publicId] ? mdiChevronUp : mdiChevronDown"
                      w="w-3.5"
                      h="h-3.5"
                      size="14"
                    />
                  </button>
                </div>
                <p
                  class="text-xs sm:text-[13px] text-ink leading-relaxed"
                  :class="expandedDescriptions[mediaInfo.publicId] ? 'whitespace-pre-line' : 'line-clamp-2'"
                >
                  {{ mediaInfo.description }}
                </p>
              </template>

              <div v-if="mediaInfo.genres && mediaInfo.genres.length > 0" class="flex flex-wrap items-center gap-1.5 pt-0.5">
                <span
                  v-for="genre in mediaInfo.genres.slice(0, 6)"
                  :key="genre"
                  class="rounded-md border border-hairline px-2.5 py-0.5 text-[11px] font-medium text-ink-muted"
                >
                  {{ genre }}
                </span>
                <span
                  v-if="mediaInfo.genres.length > 6"
                  class="rounded-md border border-hairline px-2 py-0.5 text-[11px] text-ink-muted"
                >
                  +{{ mediaInfo.genres.length - 6 }}
                </span>
              </div>
            </div>

            <!-- Footer: Secondary links & Edit grouped beside the primary CTA -->
            <div class="border-t border-hairline pt-3 flex flex-wrap items-center justify-end gap-x-4 gap-y-2">
              <div
                v-if="hasFooterLinks(mediaInfo)"
                class="flex flex-wrap items-center gap-x-3.5 gap-y-1.5 text-xs font-medium text-ink-muted"
              >
                <a
                  v-if="mediaInfo.externalIds?.anilist"
                  :href="anilistAnimeUrl(mediaInfo.externalIds.anilist)"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="inline-flex items-center gap-1 hover:text-ink transition-colors"
                >
                  <span>{{ $t('animeList.anilistButton') }}</span>
                  <UiBaseIcon :path="mdiOpenInNew" w="w-3.5" h="h-3.5" size="13" />
                </a>

                <a
                  v-if="mediaInfo.externalIds?.mal"
                  :href="malAnimeUrl(mediaInfo.externalIds.mal)"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="inline-flex items-center gap-1 hover:text-ink transition-colors"
                >
                  <span>{{ $t('animeList.malButton') }}</span>
                  <UiBaseIcon :path="mdiOpenInNew" w="w-3.5" h="h-3.5" size="13" />
                </a>

                <a
                  v-if="mediaInfo.externalIds?.tmdb"
                  :href="tmdbUrl(mediaInfo.externalIds.tmdb, mediaInfo.airingFormat)"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="inline-flex items-center gap-1 hover:text-ink transition-colors"
                >
                  <span>{{ $t('animeList.tmdbButton') }}</span>
                  <UiBaseIcon :path="mdiOpenInNew" w="w-3.5" h="h-3.5" size="13" />
                </a>

                <a
                  v-if="mediaInfo.externalIds?.imdb"
                  :href="imdbTitleUrl(mediaInfo.externalIds.imdb)"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="inline-flex items-center gap-1 hover:text-ink transition-colors"
                >
                  <span>{{ $t('animeList.imdbButton') }}</span>
                  <UiBaseIcon :path="mdiOpenInNew" w="w-3.5" h="h-3.5" size="13" />
                </a>

                <a
                  v-if="mediaInfo.externalIds?.youtube"
                  :href="youtubeChannelUrl(mediaInfo.externalIds.youtube)"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="inline-flex items-center gap-1 hover:text-ink transition-colors"
                >
                  <span>{{ $t('animeList.youtubeButton') }}</span>
                  <UiBaseIcon :path="mdiOpenInNew" w="w-3.5" h="h-3.5" size="13" />
                </a>

                <a
                  v-if="mediaInfo.externalIds?.asin"
                  :href="audibleUrl(mediaInfo.externalIds.asin)"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="inline-flex items-center gap-1 hover:text-ink transition-colors"
                >
                  <span>{{ $t('animeList.audibleButton') }}</span>
                  <UiBaseIcon :path="mdiOpenInNew" w="w-3.5" h="h-3.5" size="13" />
                </a>

                <button
                  v-if="user.isAdmin"
                  type="button"
                  class="inline-flex items-center gap-1 text-ink-muted hover:text-amber-300 transition-colors"
                  @click.stop="openEditModal(mediaInfo)"
                >
                  <UiBaseIcon :path="mdiPencilOutline" w="w-3.5" h="h-3.5" size="13" />
                  <span>{{ $t('modalMediaEdit.editButton') }}</span>
                </button>
              </div>

              <span v-if="hasFooterLinks(mediaInfo)" class="hidden sm:block h-4 w-px bg-hairline" aria-hidden="true" />

              <NuxtLink
                :to="localePath(mediaBrowsePath(mediaInfo))"
                class="nd-btn-accent inline-flex h-9 items-center gap-2 px-4 text-xs sm:text-sm font-semibold"
                @click="trackMediaSelected(mediaInfo, 'list')"
              >
                <span>{{ t('mediaBrowse.stats.openSentences') }}</span>
                <UiBaseIcon :path="mdiArrowRight" w="w-4" h="h-4" size="16" />
              </NuxtLink>
            </div>
          </article>
        </div>
      </div>

      <div v-if="loadingMore" class="flex justify-center py-8">
        <div class="animate-spin rounded-full h-8 w-8 border-b-2 border-brand-solid"></div>
      </div>

      <CommonInfiniteScrollObserver v-if="hasMore && !loading" root-margin="200px" @intersect="onSentinelVisible" />

      <!-- Crawlable/no-JS pagination; hide after infinite scroll takes over. -->
      <div v-if="nextPageLink && media.length <= pageSize" class="mt-6 text-center">
        <NuxtLink
          :to="nextPageLink"
          class="inline-block px-4 py-2 text-sm text-white/40 hover:text-white/70 transition-colors"
        >
          {{ $t('mediaBrowse.nextPage') }} &rarr;
        </NuxtLink>
      </div>

      <MediaModalMediaEdit
        v-if="user.isAdmin"
        :media="mediaToEdit"
        @update:success="onEditSuccess"
        @delete:success="onDeleteSuccess"
        @close="mediaToEdit = null"
      />
    </div>
</template>
