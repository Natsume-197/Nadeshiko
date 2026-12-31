<script setup lang="ts">
import { isSmartSearchFilterAllowed } from '@brigadasos/nadeshiko-shared/smartSearchAccess';
import { serverTimed } from '~/utils/serverTimed';
import TitleStatistics from './TitleStatistics.vue';
import MediaGrammarTab from './MediaGrammarTab.vue';
import MediaInsightPlot from './MediaInsightPlot.vue';
import { useTitleInsights } from './titleInsights';
import { useMediaGrammarCounts } from '~/composables/useMediaGrammarCounts';
import { useSimilarMedia } from '~/composables/useSimilarMedia';
import EpisodeCoverageChart from '~/components/media/EpisodeCoverageChart.vue';
import MediaCard from '~/components/media/MediaCard.vue';
import MediaSentenceBreakdown from '~/components/media/MediaSentenceBreakdown.vue';
import type { Media } from '@brigadasos/nadeshiko-sdk';
import type { MediaEpisodeRow } from '~~/server/api/media/episodes/[publicId].get';
import type { EpisodeStats } from '~~/server/api/media/episode-stats/[publicId].get';
import {
  type EpisodeComprehensionStats,
  type MediaComprehensionStats,
  type SentenceComprehensionTotals,
  type VocabularyOverview,
  useVocabulary,
} from '~/composables/useVocabulary';
import { type TrackerState, trackerTitleStatus } from '~/utils/trackerFilter';
import { apiErrorStatus, isMissing } from '~/utils/apiError';
import { mediaSummary } from '#shared/utils/mediaSummary';
import MediaEpisodeList from './MediaEpisodeList.vue';
import SimilarMedia from './SimilarMedia.vue';
import { buildTitleOverviewMetaTags } from '~/utils/metaTags';
import { mediaDifficultyBand } from '~/utils/mediaDifficulty';
import { episodeLabel, isAudiobook, isYoutube } from '~/utils/media';
import { sourceOfShow } from '~/utils/study';
import { buildMediaPath, buildMediaSentencesPath, mediaEpisodePrepPath } from '~/utils/routes';

const props = defineProps<{ statistics?: boolean }>();
// Title overview (/media/<slug>): the title's sheet, summary stats, and its episodes/chapters list.
// Legacy /media/<slug>?episode=N links redirect to /media/<slug>/sentences?episode=N.

type SortKey = 'number' | 'coverage' | 'unique' | 'sentences' | 'shortest' | 'words' | 'distinct';

const SORT_KEYS: readonly SortKey[] = ['number', 'coverage', 'unique', 'sentences', 'shortest', 'words', 'distinct'];


const { t, locale } = useI18n();
const { formatNumber } = useFormat();
const route = useRoute();
const localePath = useLocalePath();
const { mediaName } = useMediaName();
const user = userStore();
const requestFetch = import.meta.server ? useRequestFetch() : $fetch;
const { state: trackerState, titleStatus, load: loadTracker } = useTrackerSync();
const {
  overview: vocabOverview,
  isEnabled: vocabEnabled,
  hasProfile: vocabHasProfile,
  mediaComprehension,
  episodeComprehension,
  loadOverview,
  loadMediaComprehension,
  loadEpisodeComprehension,
  seedTitleComprehension,
} = useVocabulary();

const slug = computed(() => String(route.params.slug));

// Preserve legacy /media/<slug>?episode=N bookmarks by redirecting to /media/<slug>/sentences?episode=N.
if (
  !props.statistics &&
  route.query.episode !== undefined &&
  route.query.episode !== null &&
  `${route.query.episode}` !== ''
) {
  await navigateTo(
    { path: localePath(buildMediaSentencesPath(slug.value)), query: route.query },
    { redirectCode: 301, replace: true },
  );
}

// The reader's own data does not depend on the title, so the server render asks for it alongside the slug lookup
// instead of after it. Each personal request gives up after a short wait on the server; whatever is missing then
// loads in the browser after mount, as it did before.
const PERSONAL_SSR_TIMEOUT_MS = 1000;
const personalTimeout = import.meta.server ? PERSONAL_SSR_TIMEOUT_MS : undefined;
const signedInRender = import.meta.server && user.isLoggedIn;
const earlyOverview =
  signedInRender && !vocabOverview.value
    ? requestFetch<VocabularyOverview>('/v1/user/vocabulary', { timeout: PERSONAL_SSR_TIMEOUT_MS }).catch(() => null)
    : null;
const earlyTracker = signedInRender
  ? requestFetch<TrackerState>('/v1/user/connections/tracker', { timeout: PERSONAL_SSR_TIMEOUT_MS }).catch(() => null)
  : null;

// Same key as the sentences and episode pages, so moving between them reuses the lookup.
const { data: media } = await useAsyncData<Media | null>(
  () => `media-by-slug-${slug.value}`,
  (nuxtApp) =>
    serverTimed(nuxtApp, 'media', () =>
      $fetch<Media>(`/api/media/by-slug/${encodeURIComponent(slug.value)}`).catch((error) => {
        if (isMissing(apiErrorStatus(error))) return null;
        throw error;
      }),
    ),
  { watch: [slug] },
);
if (!media.value) {
  throw createError({ statusCode: 404, statusMessage: 'Media Not Found' });
}
const current = media as Ref<Media>;

// The grammar figures and the similar titles only need the title's id, so they start together with the episode
// figures instead of after them. The statistics view shows neither, and the similar titles only appear on the
// overview tab, so those views skip the lookups.
const showsSimilar = !props.statistics && route.query.tab !== 'episodes' && route.query.tab !== 'grammar';
const [{ data: rows }, { data: stats }, , { data: ssrTitleStatus }, grammarLookup] = await Promise.all([
  useAsyncData<MediaEpisodeRow[]>(
    () => `media-episodes-${media.value?.publicId ?? ''}`,
    (nuxtApp) =>
      serverTimed(nuxtApp, 'episodes', () =>
        $fetch<MediaEpisodeRow[]>(`/api/media/episodes/${current.value.publicId}`),
      ),
    { default: () => [] },
  ),
  // The figures are an enrichment: the list draws without them.
  useAsyncData<EpisodeStats[]>(
    () => `media-episode-stats-${media.value?.publicId ?? ''}`,
    (nuxtApp) =>
      serverTimed(nuxtApp, 'episode-stats', () =>
        $fetch<EpisodeStats[]>(`/api/media/episode-stats/${current.value.publicId}`).catch(() => []),
      ),
    { default: () => [] },
  ),
  // The reader's vocabulary overview and this title's coverage, stored straight into the shared vocabulary state
  // (stamped with its revision) so hydration keeps it instead of asking again.
  useAsyncData<boolean>(
    () => `media-overview-personal-${current.value.publicId}-${user.userId ?? 'guest'}`,
    (nuxtApp) =>
      serverTimed(nuxtApp, 'personal', async () => {
      if (!user.isLoggedIn) return false;
      try {
        const ov = vocabOverview.value ?? (earlyOverview ? await earlyOverview : await loadOverview());
        if (!ov) return false;
        if (!vocabOverview.value) vocabOverview.value = ov;
        if (!ov.enabled || !vocabHasProfile.value) return true;
        const id = current.value.publicId;
        const needEpisodes = !episodeComprehension.value[id];
        const needMedia = !mediaComprehension.value[id];
        const [epRes, mediaRes] = await Promise.all([
          needEpisodes
            ? requestFetch<{
                episodes: Record<string, EpisodeComprehensionStats>;
                totals?: SentenceComprehensionTotals;
              }>('/v1/search/comprehension/media/episodes', {
                method: 'POST',
                body: { mediaPublicId: id },
                timeout: personalTimeout,
              }).catch(() => null)
            : null,
          needMedia
            ? requestFetch<{ media: Record<string, MediaComprehensionStats> }>('/v1/search/comprehension/media', {
                method: 'POST',
                body: { mediaPublicIds: [id] },
                timeout: personalTimeout,
              }).catch(() => null)
            : null,
        ]);
        seedTitleComprehension(id, {
          media: mediaRes?.media?.[id] ?? null,
          episodes: epRes?.episodes ?? null,
          totals: epRes?.totals ?? null,
        });
        return true;
      } catch {
        return false;
      }
      }),
    { default: () => false },
  ),
  // Where the reader's tracker stands on this title, so progress, the next episode and the spoiler guard are drawn on
  // first paint. Only this title's status goes into the payload; the full tracker list still loads after mount.
  useAsyncData<ReturnType<typeof trackerTitleStatus>>(
    () => `media-tracker-status-${current.value.publicId}-${user.userId ?? 'guest'}`,
    (nuxtApp) =>
      serverTimed(nuxtApp, 'tracker', async () => {
      if (!user.isLoggedIn) return null;
      const state = import.meta.server ? await earlyTracker : await loadTracker();
      return trackerTitleStatus(state ?? null, current.value.publicId);
      }),
    { default: () => null },
  ),
  props.statistics ? null : useMediaGrammarCounts(() => current.value.publicId),
  showsSimilar ? useSimilarMedia(() => current.value.publicId) : null,
]);
const grammarCounts = grammarLookup?.data ?? ref(null);

const publicId = computed(() => current.value.publicId);
const title = computed(() => mediaName(current.value));
const titlePath = computed(() => localePath(buildMediaPath(slug.value)));
const unitKey = computed(() =>
  current.value.category === 'YOUTUBE'
    ? 'animeList.videos'
    : current.value.category === 'AUDIOBOOK'
      ? 'animeList.chapters'
      : 'animeList.episodes',
);

const showCoverage = computed(() => vocabEnabled.value && vocabHasProfile.value);
const coverage = computed(() => episodeComprehension.value[publicId.value] ?? null);
const statsByEpisode = computed(() => new Map((stats.value ?? []).map((entry) => [entry.episode, entry])));

// The tracker's full list replaces the server-rendered status once it has loaded in the browser.
const status = computed(() => (trackerState.value ? titleStatus(publicId.value) : ssrTitleStatus.value));
const progress = computed(() => status.value?.progress ?? 0);
const nextEpisode = computed(() => {
  const entry = status.value;
  return entry && (entry.status === 'WATCHING' || entry.status === 'PAUSED') ? entry.progress + 1 : null;
});
/** The last episode the spoiler guard shows: -1 hides the whole title, null hides nothing. */
const guardLimit = computed(() => {
  const entry = status.value;
  if (!entry?.hidden || entry.unlocked) return null;
  return entry.hidden === 'episodes' ? entry.progress : -1;
});

const sortKey = ref<SortKey>(
  SORT_KEYS.includes(route.query.sort as SortKey) ? (route.query.sort as SortKey) : 'number',
);

const allEpisodes = computed(() =>
  (rows.value ?? []).map((row) => {
    const number = row.episodeNumber;
    const own = coverage.value?.[String(number)] ?? null;
    const figures = statsByEpisode.value.get(number) ?? null;
    const limit = guardLimit.value;
    const uniquePct =
      own && own.uniqueWords > 0 ? Number(((own.uniqueKnown / own.uniqueWords) * 100).toFixed(1)) : null;
    const sentencePct =
      own && own.i0Count != null && own.totalRated > 0
        ? Number(((own.i0Count / own.totalRated) * 100).toFixed(0))
        : null;
    const sentenceI1Pct =
      own && own.i1Count != null && own.totalRated > 0
        ? Number(((own.i1Count / own.totalRated) * 100).toFixed(0))
        : null;
    return {
      number,
      label: episodeLabel(t, media.value, number),
      name: mediaName({ nameEn: row.titleEn ?? '', nameRomaji: row.titleRomaji ?? '', nameJa: row.titleJa ?? '' }),
      durationMs: row.lengthSeconds ? row.lengthSeconds * 1000 : (figures?.durationMs ?? 0),
      pct: own ? Number(own.knownWordPct.toFixed(1)) : null,
      uniquePct,
      sentencePct,
      sentenceI1Pct,
      sentenceLocked: Boolean(own?.locked),
      figures,
      next: number === nextEpisode.value,
      seen: status.value ? number <= progress.value : false,
      locked: limit !== null && number > limit && number !== nextEpisode.value,
      path: localePath(buildMediaSentencesPath(slug.value, number)),
      prepPath: localePath(mediaEpisodePrepPath(slug.value, number)),
    };
  }),
);
type EpisodeView = (typeof allEpisodes.value)[number];

const episodes = computed(() => {
  const list = [...allEpisodes.value];
  const byNumber = (a: EpisodeView, b: EpisodeView) => a.number - b.number;
  switch (sortKey.value) {
    case 'coverage':
      return list.sort((a, b) => (rowCoverage(b) ?? -1) - (rowCoverage(a) ?? -1) || byNumber(a, b));
    case 'unique':
      return list.sort((a, b) => (b.uniquePct ?? -1) - (a.uniquePct ?? -1) || byNumber(a, b));
    case 'sentences':
      return list.sort((a, b) => (b.figures?.segments ?? -1) - (a.figures?.segments ?? -1) || byNumber(a, b));
    case 'shortest':
      return list.sort((a, b) => a.durationMs - b.durationMs || byNumber(a, b));
    case 'words':
      return list.sort((a, b) => (b.figures?.words ?? -1) - (a.figures?.words ?? -1) || byNumber(a, b));
    case 'distinct':
      return list.sort((a, b) => (b.figures?.uniqueWords ?? -1) - (a.figures?.uniqueWords ?? -1) || byNumber(a, b));
    default:
      return list.sort(byNumber);
  }
});

const personalInsights = computed(
  () => user.isLoggedIn && showCoverage.value && isSmartSearchFilterAllowed(vocabOverview.value?.access),
);
const profileKey = computed(() =>
  personalInsights.value ? user.userId + ':' + vocabOverview.value?.revision : undefined,
);
const titleCoverage = computed(() =>
  showCoverage.value ? mediaComprehension.value[publicId.value]?.knownWordPct : undefined,
);
const statsPath = computed(() => localePath(buildMediaPath(slug.value) + '/stats'));
function rowCoverage(row: EpisodeView) {
  return showCoverage.value ? row.pct : row.figures?.words ? row.figures.estimates?.k1000 : null;
}
const listRows = computed(() =>
  episodes.value.map((row) => ({
    ...row,
    coverage: rowCoverage(row),
    segments: row.figures?.segments ?? null,
    words: row.figures?.words ?? null,
    uniqueWords: row.figures?.uniqueWords ?? null,
    charsPerMinute: row.figures?.charsPerMinute ?? null,
  })),
);
const canPlot = computed(() => allEpisodes.value.filter((row) => rowCoverage(row) != null).length >= 2);
const sortSuffix = computed(() => (sortKey.value !== 'number' ? `?sort=${sortKey.value}` : ''));
const sortOptions = computed(() => {
  const labelFor: Record<SortKey, string> = {
    number: t('mediaEpisodes.sort.number'),
    coverage: t('mediaEpisodes.coverage'),
    unique: t('mediaEpisodes.unique'),
    sentences: t('mediaBrowse.stats.sentences'),
    shortest: t('mediaEpisodes.sort.shortest'),
    words: t('mediaBrowse.stats.wordCount'),
    distinct: t('mediaEpisodes.distinct'),
  };
  return SORT_KEYS.filter((key) => key !== 'unique' || showCoverage.value).map((value) => ({
    value,
    label: labelFor[value],
  }));
});

const titleFigures = computed(() => {
  const data = grammarCounts.value;
  if (!data || !Array.isArray(data.counts)) return undefined;
  return {
    id: publicId.value,
    grammar: data.counts.filter((entry) => entry.count > 0).length,
    kanji: data.uniqueKanji,
  };
});
// Apply the episode difficulty bands to the word-weighted 5k reference coverage.
const difficultyBand = computed(() => {
  let words = 0;
  let covered = 0;
  for (const row of stats.value ?? []) {
    if (!row.words || row.estimates?.k5000 == null) continue;
    words += row.words;
    covered += row.words * row.estimates.k5000;
  }
  if (!words) return undefined;
  return covered / words >= 90 ? 1 : covered / words >= 82 ? 2 : 3;
});
const cardMedia = computed(() => ({ ...current.value, slug: slug.value }));
const totals = computed(() => mediaSummary(rows.value ?? [], stats.value ?? []));

type OverviewTab = 'overview' | 'episodes' | 'grammar';
const activeTab = ref<OverviewTab>(
  route.query.tab === 'episodes' || route.query.tab === 'grammar' ? route.query.tab : 'overview',
);
watch(
  () => route.query.tab,
  (tab) => {
    if (tab === 'episodes' || tab === 'overview' || tab === 'grammar') activeTab.value = tab;
  },
);
function selectTab(tab: OverviewTab) {
  activeTab.value = tab;
}

const orderedEpisodes = computed(() => [...allEpisodes.value].sort((a, b) => a.number - b.number));
const isSeries = computed(() => orderedEpisodes.value.length > 1);
const wholeText = computed(() =>
  isAudiobook(current.value)
    ? 'study.add.sourceBook'
    : isYoutube(current.value)
      ? 'study.add.sourceChannel'
      : 'study.add.sourceTitle',
);
/** A film is its only episode. */
const film = computed(() =>
  current.value.airingFormat === 'MOVIE' && !isSeries.value ? orderedEpisodes.value[0]?.number : undefined,
);
const chartBlockSize = 12;
const chartStart = ref(0);
const episodeChartRanges = computed(() =>
  Array.from({ length: Math.ceil(orderedEpisodes.value.length / chartBlockSize) }, (_, i) => {
    const start = i * chartBlockSize;
    const first = orderedEpisodes.value[start]?.number;
    const last = orderedEpisodes.value[start + chartBlockSize - 1]?.number ?? orderedEpisodes.value.at(-1)?.number;
    return {
      value: start,
      label: t('coverageChart.range', {
        range: first === last ? String(first) : `${first}–${last}`,
        total: orderedEpisodes.value.length,
      }),
    };
  }),
);
const visibleChartEpisodes = computed(() =>
  orderedEpisodes.value.slice(chartStart.value, chartStart.value + chartBlockSize),
);
// /stats draws its plots from TitleStatistics' own source; a second one here would send the same request twice.
const insightsSource = props.statistics
  ? undefined
  : useTitleInsights({
      get publicId() {
        return publicId.value;
      },
      get profileKey() {
        return profileKey.value;
      },
    });
watch(publicId, () => {
  chartStart.value = 0;
});

function setSort(key: SortKey) {
  sortKey.value = key;
  void navigateTo({ query: { ...route.query, sort: key === 'number' ? undefined : key } }, { replace: true });
}

onMounted(() => {
  if (!userStore().isLoggedIn) return;
  void loadTracker();
  if (!vocabOverview.value) void loadOverview();
});

if (import.meta.client) {
  watch(
    () => [publicId.value, showCoverage.value, isSmartSearchFilterAllowed(vocabOverview.value?.access)] as const,
    ([id, shown]) => {
      if (shown) {
        void loadEpisodeComprehension(id);
        void loadMediaComprehension([id]);
      }
    },
    { immediate: true },
  );
}

const metaDecimal = computed(() => new Intl.NumberFormat(locale.value, { maximumFractionDigits: 1 }));
// Built from the media row and the episode figures loaded above, so the difficulty and speed are in the SSR head.
useHead(
  computed(() =>
    buildTitleOverviewMetaTags(
      {
        title: title.value,
        statistics: Boolean(props.statistics),
        unitLabel: t(unitKey.value),
        episodeCount: current.value.episodeCount ?? 0,
        sentenceCount: current.value.segmentCount ?? 0,
        difficultyScore: current.value.difficultyScore,
        difficultyBand: mediaDifficultyBand(current.value) ?? difficultyBand.value,
        speechSpeed: current.value.speechSpeed,
      },
      t,
      formatNumber,
      (value) => metaDecimal.value.format(value),
    ),
  ),
);

useSchemaOrg(
  computed(() => [
    defineWebPage({ '@type': 'CollectionPage' }),
    defineBreadcrumb({
      itemListElement: [
        { name: t('navbar.buttons.home'), item: localePath('/') },
        { name: t('seo.media.title'), item: localePath('/media') },
        { name: title.value, item: titlePath.value },
        ...(props.statistics ? [{ name: t('mediaInsights.stats'), item: statsPath.value }] : []),
      ],
    }),
  ]),
);
</script>

<template>
  <div class="nd-page-narrow min-h-dvh px-4 pb-8 pt-5 md:px-0 sm:pt-7">
    <TitleStatistics
      v-if="statistics"
      :key="publicId"
      :media="cardMedia"
      :title="title"
      :back-path="titlePath + sortSuffix"
      :episodes="allEpisodes"
      :profile-key="profileKey"
      :personal="showCoverage"
      :unit-key="unitKey"
    />
    <template v-else>
      <MediaCard data-testid="media-episodes-sheet" :media-info="cardMedia" :summary="totals" overview
        :progress="status?.progress" :band="difficultyBand"
        :figures="titleFigures?.id === publicId ? titleFigures : undefined" />

      <div
        role="tablist"
        data-testid="media-overview-tabs"
        class="mt-5 flex items-center gap-6 border-b border-hairline text-sm"
      >
        <button
          type="button"
          role="tab"
          data-testid="media-tab-overview"
          :aria-selected="activeTab === 'overview'"
          class="-mb-px inline-flex items-center gap-1.5 border-b-2 pb-2.5 transition-colors"
          :class="activeTab === 'overview' ? 'border-ink font-semibold text-ink' : 'border-transparent font-medium text-ink-muted hover:text-ink'"
          @click="selectTab('overview')"
        >
          <span>{{ t('mediaEpisodes.overviewTab') }}</span>
        </button>
        <button
          type="button"
          role="tab"
          data-testid="media-tab-episodes"
          :aria-selected="activeTab === 'episodes'"
          class="-mb-px inline-flex items-center gap-1.5 border-b-2 pb-2.5 transition-colors"
          :class="activeTab === 'episodes' ? 'border-ink font-semibold text-ink' : 'border-transparent font-medium text-ink-muted hover:text-ink'"
          @click="selectTab('episodes')"
        >
          <span class="first-letter:uppercase">{{ $t(unitKey) }}</span>
          <span class="rounded-full bg-surface-lift px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-ink-muted">
            {{ formatNumber(episodes.length) }}
          </span>
        </button>
        <button
          type="button"
          role="tab"
          data-testid="media-tab-grammar"
          :aria-selected="activeTab === 'grammar'"
          class="-mb-px inline-flex items-center gap-1.5 border-b-2 pb-2.5 transition-colors"
          :class="activeTab === 'grammar' ? 'border-ink font-semibold text-ink' : 'border-transparent font-medium text-ink-muted hover:text-ink'"
          @click="selectTab('grammar')"
        >
          <span>{{ t('searchFilters.grammarTitle') }}</span>
          <span
            v-if="titleFigures?.id === publicId && titleFigures.grammar"
            class="rounded-full bg-surface-lift px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-ink-muted"
          >
            {{ formatNumber(titleFigures.grammar) }}
          </span>
        </button>
      </div>

      <template v-if="activeTab === 'overview'">
        <MediaSentenceBreakdown :media="cardMedia" :title="title" />
        <EpisodeCoverageChart
          v-if="canPlot"
          :key="publicId"
          class="mt-3.5"
          :episodes="allEpisodes"
          :category="current.category"
          :personal="showCoverage"
          :title-coverage="titleCoverage"
        />

        <SimilarMedia :public-id="publicId" />
      </template>

      <template v-else-if="activeTab === 'episodes'">
        <div v-if="isSeries" class="mt-4 space-y-3">
          <div v-if="episodeChartRanges.length > 1" class="flex justify-end">
            <UiSelectMenu
              v-model="chartStart"
              :options="episodeChartRanges"
              :label="t('coverageChart.selectRange')"
              size="sm"
              test-id="stats-range"
              align="end"
            />
          </div>
          <div class="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <section class="min-w-0 rounded-xl border border-hairline bg-card-background p-4 sm:p-5">
              <MediaInsightPlot
                :source="insightsSource"
                :public-id="publicId"
                :profile-key="profileKey"
                hide-link
                metric="understanding"
                :episodes="visibleChartEpisodes"
              />
            </section>
            <section class="min-w-0 rounded-xl border border-hairline bg-card-background p-4 sm:p-5">
              <MediaInsightPlot
                :source="insightsSource"
                :public-id="publicId"
                :profile-key="profileKey"
                hide-link
                metric="reuse"
                :episodes="visibleChartEpisodes"
              />
            </section>
          </div>
        </div>

        <div class="mt-4 mb-2.5 flex flex-wrap items-center justify-between gap-2">
          <div class="flex flex-wrap gap-2">
            <StudySourceButton :source="sourceOfShow(current, film)" :label="$t(isSeries ? wholeText : 'study.add.sourceEpisode')" />
          </div>
          <UiSelectMenu
            :model-value="sortKey"
            test-id="media-episodes-sort"
            :label="$t('episodePrep.sortLabel')"
            :options="sortOptions"
            align="end"
            @update:model-value="setSort"
          />
        </div>

        <MediaEpisodeList v-if="episodes.length" :episodes="listRows" :show-coverage="showCoverage" />
        <p v-else class="py-10 text-center text-sm text-ink-faint">{{ $t('episodePrep.noMatch') }}</p>
      </template>

      <MediaGrammarTab
        v-else
        :key="publicId"
        :public-id="publicId"
      />
    </template>
  </div>
</template>
