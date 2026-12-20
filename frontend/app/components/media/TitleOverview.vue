<script setup lang="ts">
import { isSmartSearchFilterAllowed } from '@brigadasos/nadeshiko-shared/smartSearchAccess';
import TitleStatistics from './TitleStatistics.vue';
import MediaGrammarTab from './MediaGrammarTab.vue';
import MediaInsightPlot from './MediaInsightPlot.vue';
import { useTitleInsights } from './titleInsights';
import type { MediaGrammarCounts } from '~~/server/api/media/grammar/[publicId].get';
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
  useVocabulary,
} from '~/composables/useVocabulary';
import { apiErrorStatus, isMissing } from '~/utils/apiError';
import { mediaSummary } from '#shared/utils/mediaSummary';
import MediaEpisodeList from './MediaEpisodeList.vue';
import SimilarMedia from './SimilarMedia.vue';
import { buildDefaultMetaTags } from '~/utils/metaTags';
import { episodeLabel } from '~/utils/media';
import { buildMediaPath, buildMediaSentencesPath, mediaEpisodePrepPath } from '~/utils/routes';

const props = defineProps<{ statistics?: boolean }>();
// Title overview (/media/<slug>): the title's sheet, summary stats, and its episodes/chapters list.
// Legacy /media/<slug>?episode=N links redirect to /media/<slug>/sentences?episode=N.

type SortKey = 'number' | 'coverage' | 'unique' | 'sentences' | 'shortest' | 'words' | 'distinct';

const SORT_KEYS: readonly SortKey[] = ['number', 'coverage', 'unique', 'sentences', 'shortest', 'words', 'distinct'];


const { t } = useI18n();
const { formatNumber } = useFormat();
const route = useRoute();
const localePath = useLocalePath();
const { mediaName } = useMediaName();
const user = userStore();
const requestFetch = import.meta.server ? useRequestFetch() : $fetch;
const { titleStatus, load: loadTracker } = useTrackerSync();
const {
  overview: vocabOverview,
  isEnabled: vocabEnabled,
  hasProfile: vocabHasProfile,
  mediaComprehension,
  episodeComprehension,
  episodeComprehensionTotals,
  loadOverview,
  loadMediaComprehension,
  loadEpisodeComprehension,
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

// Same key as the sentences and episode pages, so moving between them reuses the lookup.
const { data: media } = await useAsyncData<Media | null>(
  () => `media-by-slug-${slug.value}`,
  () =>
    $fetch<Media>(`/api/media/by-slug/${encodeURIComponent(slug.value)}`).catch((error) => {
      if (isMissing(apiErrorStatus(error))) return null;
      throw error;
    }),
  { watch: [slug] },
);
if (!media.value) {
  throw createError({ statusCode: 404, statusMessage: 'Media Not Found' });
}
const current = media as Ref<Media>;

const [{ data: rows }, { data: stats }, { data: personal }] = await Promise.all([
  useAsyncData<MediaEpisodeRow[]>(
    () => `media-episodes-${media.value?.publicId ?? ''}`,
    () => $fetch<MediaEpisodeRow[]>(`/api/media/episodes/${current.value.publicId}`),
    { default: () => [] },
  ),
  // The figures are an enrichment: the list draws without them.
  useAsyncData<EpisodeStats[]>(
    () => `media-episode-stats-${media.value?.publicId ?? ''}`,
    () => $fetch<EpisodeStats[]>(`/api/media/episode-stats/${current.value.publicId}`).catch(() => []),
    { default: () => [] },
  ),
  // Preload personal vocabulary overview + title/per-episode coverage during SSR so logged-in readers get 0 ms first paint.
  useAsyncData(
    () => `media-overview-personal-${current.value.publicId}-${user.userId ?? 'guest'}`,
    async () => {
      if (!user.isLoggedIn) return { ov: null, mediaComp: null, episodes: null, totals: null };
      try {
        const ov = vocabOverview.value ?? (await requestFetch<typeof vocabOverview.value>('/v1/user/vocabulary'));
        if (!ov) return { ov: null, mediaComp: null, episodes: null, totals: null };
        const hasProf =
          ov.enabled &&
          (ov.counts.known > 0 ||
            ov.counts.learning > 0 ||
            ov.counts.ignored > 0 ||
            ov.frequencyBootstrapRank !== null);
        if (!hasProf) return { ov, mediaComp: null, episodes: null, totals: null };
        const cachedEp = episodeComprehension.value[current.value.publicId] ?? null;
        const cachedTotals = episodeComprehensionTotals.value[current.value.publicId] ?? null;
        const cachedMedia = mediaComprehension.value[current.value.publicId] ?? null;
        const [epRes, mediaRes] = await Promise.all([
          cachedEp
            ? Promise.resolve({ episodes: cachedEp, totals: cachedTotals ?? undefined })
            : requestFetch<{
                episodes: Record<string, EpisodeComprehensionStats>;
                totals?: SentenceComprehensionTotals;
              }>('/v1/search/comprehension/media/episodes', {
                method: 'POST',
                body: { mediaPublicId: current.value.publicId },
              }).catch(() => null),
          cachedMedia
            ? Promise.resolve({ media: { [current.value.publicId]: cachedMedia } })
            : requestFetch<{ media: Record<string, MediaComprehensionStats> }>('/v1/search/comprehension/media', {
                method: 'POST',
                body: { mediaPublicIds: [current.value.publicId] },
              }).catch(() => null),
        ]);
        return {
          ov,
          mediaComp: mediaRes?.media?.[current.value.publicId] ?? null,
          episodes: epRes?.episodes ?? null,
          totals: epRes?.totals ?? null,
        };
      } catch {
        return { ov: null, mediaComp: null, episodes: null, totals: null };
      }
    },
    { default: () => ({ ov: null, mediaComp: null, episodes: null, totals: null }) },
  ),
]);

if (personal.value?.ov && !vocabOverview.value) {
  vocabOverview.value = personal.value.ov;
}
if (personal.value?.mediaComp && !mediaComprehension.value[current.value.publicId]) {
  mediaComprehension.value = {
    ...mediaComprehension.value,
    [current.value.publicId]: personal.value.mediaComp,
  };
}
if (personal.value?.episodes && !episodeComprehension.value[current.value.publicId]) {
  episodeComprehension.value = {
    ...episodeComprehension.value,
    [current.value.publicId]: personal.value.episodes,
  };
}
if (personal.value?.totals && !episodeComprehensionTotals.value[current.value.publicId]) {
  episodeComprehensionTotals.value = {
    ...episodeComprehensionTotals.value,
    [current.value.publicId]: personal.value.totals,
  };
}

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

const status = computed(() => titleStatus(publicId.value));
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

const titleFigures = ref<{ id: string; grammar: number; kanji?: number }>();
if (import.meta.client) {
  watch(
    publicId,
    (id) => {
      void $fetch<MediaGrammarCounts>(`/api/media/grammar/${id}`)
        .then((data) => {
          if (!data || !Array.isArray(data.counts)) return;
          titleFigures.value = {
            id,
            grammar: data.counts.filter((entry) => entry.count > 0).length,
            kanji: data.uniqueKanji,
          };
        })
        .catch(() => {
          /* Grammar and kanji counts are optional enrichments on the title sheet. */
        });
    },
    { immediate: true },
  );
}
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
const insightsSource = useTitleInsights({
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

useHead(
  computed(() =>
    buildDefaultMetaTags(
      `${title.value} · ${t(props.statistics ? 'mediaInsights.stats' : unitKey.value)}`,
      `${title.value}: ${t(unitKey.value)} · ${formatNumber(current.value.segmentCount)} ${t('animeList.sentenceCount')}`,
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
      :title-coverage="titleCoverage"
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
        <section class="mt-3.5 min-w-0 rounded-xl border border-hairline bg-card-background p-4 sm:p-5">
          <MediaInsightPlot
            :source="insightsSource"
            :public-id="publicId"
            :profile-key="profileKey"
            :mine="titleCoverage"
            metric="ranked"
            :episodes="orderedEpisodes"
          />
        </section>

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
                :mine="titleCoverage"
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
                :mine="titleCoverage"
                hide-link
                metric="reuse"
                :episodes="visibleChartEpisodes"
              />
            </section>
          </div>
        </div>

        <div class="mt-4 mb-2.5 flex items-center justify-end">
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
