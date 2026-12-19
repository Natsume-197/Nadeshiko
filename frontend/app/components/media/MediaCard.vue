<script setup lang="ts">
import { useIntersectionObserver, useResizeObserver } from '@vueuse/core';
import type { MediaSummaryFigures } from '#shared/utils/mediaSummary';
import { formatDuration } from '~/utils/episodePrep';
import type { Media } from '@brigadasos/nadeshiko-sdk';
import {
  mdiArrowRight, mdiBookOpenPageVariantOutline, mdiChatOutline, mdiClockOutline,
  mdiFormatListNumbered, mdiOpenInNew, mdiPencilOutline, mdiSpeedometer, mdiTranslate,
} from '@mdi/js';
import { userStore } from '@/stores/auth';
import { useVocabulary } from '~/composables/useVocabulary';
import { useMediaLabels } from '~/composables/useMediaLabels';
import { mediaBrowsePath, mediaEpisodesPath, mediaSentencesPath } from '~/utils/routes';

const props = defineProps<{ mediaInfo: Media; overview?: boolean; summary?: MediaSummaryFigures }>();
const emit = defineEmits<{ edit: [media: Media]; select: [mode: string] }>();
const user = userStore();
const localePath = useLocalePath();
const { t } = useI18n();
const { formatNumber } = useFormat();
const { mediaName, language } = useMediaName();
const { categoryLabel, mediaReleaseLabel, optionLabel } = useMediaLabels();
const { isConnected: trackerConnected } = useTrackerSync();
const expanded = ref(false);
const card = ref<HTMLElement | null>(null);
const catalogSummary = ref<MediaSummaryFigures>();
const summary = computed(() => props.summary ?? catalogSummary.value);
const partCount = computed(() => summary.value?.episodeCount || props.mediaInfo.episodeCount);
const partKey = computed(() => {
  if (props.mediaInfo.category === 'AUDIOBOOK') return 'animeList.chapters';
  return props.mediaInfo.category === 'YOUTUBE' ? 'animeList.videos' : 'animeList.episodes';
});

// List cards are keyed by publicId. The overview already has these figures during SSR.
if (!props.overview) {
  const { stop } = useIntersectionObserver(card, ([entry]) => {
    if (!entry?.isIntersecting) return;
    stop();
    void $fetch<MediaSummaryFigures>(`/api/media/summary/${props.mediaInfo.publicId}`)
      .then((data) => { catalogSummary.value = data; })
      .catch(() => { /* Keep the catalog figures when the episode index is unavailable. */ });
  }, { rootMargin: '400px 0px' });
}

const synopsis = ref<HTMLElement | null>(null);
const synopsisId = useId();
const canExpand = ref(false);

function measureSynopsis() {
  const el = synopsis.value;
  if (el && !expanded.value) canExpand.value = el.scrollHeight > el.clientHeight + 1;
}

onMounted(measureSynopsis);
useResizeObserver(synopsis, measureSynopsis);
watch(() => props.mediaInfo.description, () => {
  expanded.value = false;
  nextTick(measureSynopsis);
});
const {
  isEnabled: vocabEnabled,
  hasProfile: vocabHasProfile,
  mediaComprehension,
} = useVocabulary();

const comp = computed(() =>
  vocabEnabled.value && vocabHasProfile.value ? mediaComprehension.value[props.mediaInfo.publicId] : undefined,
);
const uniquePct = computed(() => {
  const stats = comp.value;
  if (stats?.uniqueWordPct !== undefined) return stats.uniqueWordPct;
  if (stats?.uniqueWordCount && stats.uniqueKnownCount !== undefined) {
    return Number(((100 * stats.uniqueKnownCount) / stats.uniqueWordCount).toFixed(1));
  }
  return undefined;
});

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
/** Audiobook and YouTube covers are square, so the list card frames them square instead of as a poster. */
function hasSquareCover(mediaInfo: Media): boolean {
  return mediaInfo.category === 'AUDIOBOOK' || mediaInfo.category === 'YOUTUBE';
}

/** Characters per episode, chapter or video, rounded to the hundred; null for single-part titles. */
function charactersPerPart(mediaInfo: Media): number | null {
  const characters = cardStat(mediaInfo, 'characterCount');
  const parts = partCount.value ?? 0;
  if (!characters || parts < 2) return null;
  return Math.round(characters / parts / 100) * 100;
}

function perPartKey(mediaInfo: Media): string {
  if (mediaInfo.category === 'AUDIOBOOK') return 'mediaBrowse.stats.perChapter';
  if (mediaInfo.category === 'YOUTUBE') return 'mediaBrowse.stats.perVideo';
  return 'mediaBrowse.stats.perEpisode';
}

type CardStatKey = 'wordCount' | 'uniqueWordCount' | 'characterCount' | 'avgSentenceLength';

/** A title's text figure from the catalog row, or from the reader's coverage response when the row lacks it. */
function cardStat(mediaInfo: Media, key: CardStatKey): number | null {
  const value = mediaInfo[key] ?? comp.value?.[key];
  if (value != null) return value;
  if (key === 'wordCount') return summary.value?.words ?? null;
  if (key === 'avgSentenceLength' && mediaInfo.characterCount && mediaInfo.segmentCount) {
    return Math.round((mediaInfo.characterCount / mediaInfo.segmentCount) * 10) / 10;
  }
  return null;
}

const detailId = useId();
const activeDetail = ref<string | null>(null);

function showDetail(event: MouseEvent, key: string) {
  // Touch browsers do not always focus a tapped button.
  (event.currentTarget as HTMLButtonElement).focus({ preventScroll: true });
  activeDetail.value = key;
}

const textFigures = computed(() => {
  const media = props.mediaInfo;
  const average = cardStat(media, 'avgSentenceLength');
  const unique = cardStat(media, 'uniqueWordCount');
  const perPart = charactersPerPart(media);
  return [
    {
      key: 'sentences',
      icon: mdiChatOutline,
      label: t('mediaBrowse.stats.sentences'),
      value: media.segmentCount,
      detail: average ? `${t('mediaBrowse.stats.avgSentence')} ${average} ${t('mediaBrowse.stats.charsUnit')}` : null,
    },
    {
      key: 'words',
      icon: mdiBookOpenPageVariantOutline,
      label: t('mediaBrowse.stats.wordCount'),
      value: cardStat(media, 'wordCount'),
      detail: unique ? `${t('mediaBrowse.stats.uniqueWords')} ${formatNumber(unique)}` : null,
    },
    {
      key: 'characters',
      icon: mdiTranslate,
      label: t('mediaBrowse.stats.characterCount'),
      value: cardStat(media, 'characterCount'),
      detail: perPart ? t(perPartKey(media), { count: formatNumber(perPart) }) : null,
    },
  ].filter((figure) => figure.key === 'sentences' || figure.value);
});

function hasFooterLinks(mediaInfo: Media): boolean {
  const ext = mediaInfo.externalIds;
  return Boolean(
    (!props.overview && user.isAdmin) ||
      ext?.anilist ||
      ext?.mal ||
      ext?.tmdb ||
      ext?.imdb ||
      ext?.youtube ||
      ext?.asin,
  );
}
</script>

<template>
  <article ref="card" class="flex flex-col gap-2.5 rounded-xl border border-hairline bg-card-background p-3.5 sm:px-5 sm:py-4">
    <div class="grid grid-cols-[6.5rem_minmax(0,1fr)] items-start gap-x-3 gap-y-3 sm:gap-x-5 sm:grid-rows-[auto_1fr]"
      :class="mediaInfo.description ? 'sm:grid-cols-[10rem_minmax(0,1fr)]' : 'sm:grid-cols-[7rem_minmax(0,1fr)]'">
      <div class="flex min-w-0 flex-col gap-2 text-xs tabular-nums sm:row-span-2">
        <NuxtLink
          :to="localePath(overview ? mediaSentencesPath(mediaInfo) : mediaBrowsePath(mediaInfo))"
          data-testid="media-card-cover"
          class="relative block max-w-full shrink-0 self-center overflow-hidden rounded-md bg-surface-lift shadow-lg shadow-black/40 ring-1 ring-white/10"
          :class="hasSquareCover(mediaInfo) ? 'aspect-square w-full' : 'aspect-[2/3] w-20 sm:w-[7.5rem]'"
          @click="emit('select', 'list')"
        >
          <!-- Audiobook covers are square: in a square frame they fill it, with no blurred fill around them. -->
          <img
            v-if="mediaInfo.category === 'AUDIOBOOK'"
            :src="mediaInfo.coverUrl"
            :alt="$t('common.coverAlt', { name: mediaName(mediaInfo) || mediaInfo.nameEn || mediaInfo.nameRomaji || mediaInfo.nameJa })"
            loading="lazy"
            class="absolute inset-0 size-full object-cover"
          />
          <MediaCover
            v-else
            :media="mediaInfo"
            :alt="$t('common.coverAlt', { name: mediaName(mediaInfo) || mediaInfo.nameEn || mediaInfo.nameRomaji || mediaInfo.nameJa })"
          />
        </NuxtLink>
        <div
          v-if="comp?.totalRated"
          data-testid="media-card-coverage"
          class="flex flex-col gap-1"
        >
          <span class="font-semibold text-ink" :title="t('mediaBrowse.stats.coverageTooltip')">
            {{ t('mediaBrowse.stats.vocabularyCoverage') }}
          </span>
          <div class="flex flex-col gap-0.5">
            <div class="flex flex-wrap items-baseline justify-between gap-x-1">
              <span class="text-ink-muted">{{ t('mediaBrowse.stats.allWords') }}</span>
              <span class="font-semibold text-ink">{{ comp?.knownWordPct }}%</span>
            </div>
            <div class="h-1 w-full overflow-hidden rounded-full bg-surface-lift">
              <div
                data-testid="media-card-coverage-bar"
                class="h-full rounded-full bg-emerald-500/70"
                :style="{ width: `${Math.min(100, comp?.knownWordPct ?? 0)}%` }"
              />
            </div>
          </div>
          <div v-if="uniquePct !== undefined" class="flex flex-col gap-0.5">
            <div class="flex flex-wrap items-baseline justify-between gap-x-1">
              <span class="text-ink-muted">{{ t('mediaBrowse.stats.uniqueWords') }}</span>
              <span class="font-semibold text-ink">{{ uniquePct }}%</span>
            </div>
            <div class="h-1 w-full overflow-hidden rounded-full bg-surface-lift">
              <div
                data-testid="media-card-unique-coverage-bar"
                class="h-full rounded-full bg-emerald-500/45"
                :style="{ width: `${Math.min(100, uniquePct ?? 0)}%` }"
              />
            </div>
          </div>
        </div>
      </div>

      <div class="flex min-w-0 flex-1 flex-col">
        <div class="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-ink-muted tabular-nums">
          <span class="font-medium text-ink">{{ categoryLabel(mediaInfo.category) }}</span>
          <template v-if="mediaInfo.airingFormat && !hasSquareCover(mediaInfo)">
            <span class="text-ink-faint">·</span>
            <span>{{ optionLabel('format', mediaInfo.airingFormat) }}</span>
          </template>
          <template v-if="mediaReleaseLabel(mediaInfo)">
            <span class="text-ink-faint">·</span>
            <span>{{ mediaReleaseLabel(mediaInfo) }}</span>
          </template>
          <template v-if="mediaInfo.studio">
            <span class="text-ink-faint">·</span>
            <span>{{ mediaInfo.studio }}</span>
          </template>
        </div>

        <h1 v-if="overview" data-testid="media-card-title" class="mt-1 text-balance text-lg font-bold [overflow-wrap:anywhere] leading-tight text-ink sm:text-xl">
          {{ mediaName(mediaInfo) }}
        </h1>
        <NuxtLink
          v-else
          :to="localePath(mediaBrowsePath(mediaInfo))"
          class="mt-1 block text-balance text-lg font-bold [overflow-wrap:anywhere] leading-tight text-ink transition-colors hover:text-brand sm:text-xl"
          @click="emit('select', 'list')"
        >
          <span lang="ja" data-testid="media-card-title">{{ mediaName(mediaInfo) }}</span>
        </NuxtLink>

        <p v-if="secondaryMediaNames(mediaInfo)" lang="ja" class="mt-1 truncate text-[13px] text-ink-faint">
          {{ secondaryMediaNames(mediaInfo) }}
        </p>
        <template v-if="trackerConnected">
          <MediaTrackerStatus :media="mediaInfo" />
          <MediaNextEpisode :media="mediaInfo" />
        </template>

        <div v-if="mediaInfo.description" class="relative mt-2 text-sm leading-5 text-ink-muted">
          <p
            :id="synopsisId"
            ref="synopsis"
            data-testid="media-card-synopsis"
            class="[overflow-wrap:anywhere]"
            :class="expanded ? 'whitespace-pre-line' : 'line-clamp-2'"
          >{{ mediaInfo.description }}</p>
          <button
            v-if="canExpand"
            type="button"
            data-testid="media-card-read-more"
            class="font-medium text-ink transition-colors hover:text-brand"
            :class="expanded ? 'mt-1' : 'synopsis-more absolute bottom-0 end-0 ps-4'"
            :aria-controls="synopsisId"
            :aria-expanded="expanded"
            @click.stop="expanded = !expanded"
          >
            <span v-if="!expanded" aria-hidden="true" class="text-ink-muted">… </span>
            {{ expanded ? t('mediaBrowse.stats.viewLess') : t('mediaBrowse.stats.viewMore') }}
          </button>
        </div>
        <div v-if="mediaInfo.genres && mediaInfo.genres.length > 0" class="mt-2 flex flex-wrap items-center gap-1.5">
          <span
            v-for="genre in mediaInfo.genres.slice(0, 6)"
            :key="genre"
            class="rounded-md bg-surface-lift px-2.5 py-1 text-xs font-medium text-ink-muted"
          >
            {{ genre }}
          </span>
          <span v-if="mediaInfo.genres.length > 6" class="px-1 text-xs text-ink-muted">
            +{{ mediaInfo.genres.length - 6 }}
          </span>
        </div>
      </div>

      <div
        data-testid="media-card-info"
        class="media-figures col-span-full min-w-0 self-center text-sm tabular-nums sm:col-span-1"
      >
        <div class="figure-rows">
          <dl class="flex gap-y-2">
            <div v-for="figure in textFigures" :key="figure.key" :data-testid="`media-card-${figure.key}`">
              <dt class="text-ink-muted">
                <UiBaseIcon :path="figure.icon" size="16" w="w-4" h="h-4" aria-hidden="true" />
                <span class="first-letter:uppercase">{{ figure.label }}</span>
              </dt>
              <dd class="text-ink">
                <button
                  v-if="figure.detail"
                  type="button"
                  class="cursor-help rounded-sm font-semibold underline decoration-dotted decoration-ink-faint underline-offset-4 hover:decoration-ink"
                  :aria-label="`${figure.label} ${formatNumber(figure.value ?? 0)}`"
                  :aria-describedby="`${detailId}-${figure.key}`"
                  @pointerenter="activeDetail = figure.key"
                  @pointerleave="activeDetail = $event.pointerType === 'touch' ? activeDetail : null"
                  @focus="activeDetail = figure.key"
                  @blur="activeDetail = null"
                  @click="showDetail($event, figure.key)"
                  @keydown.esc.stop="activeDetail = null"
                >{{ formatNumber(figure.value ?? 0) }}</button>
                <template v-else>{{ formatNumber(figure.value ?? 0) }}</template>
                <span
                  v-if="figure.detail"
                  :hidden="activeDetail !== figure.key"
                  :id="`${detailId}-${figure.key}`"
                  role="tooltip"
                  :data-testid="figure.key === 'characters' ? 'media-card-chars-per-part' : undefined"
                  class="pointer-events-none absolute bottom-full start-0 z-10 mb-1 w-max max-w-full rounded-md border border-hairline bg-surface-lift px-2.5 py-1.5 text-xs font-medium text-ink shadow-lg"
                >{{ figure.detail }}</span>
              </dd>
            </div>
          </dl>
          <dl v-if="partCount || summary?.durationMs || summary?.speed" class="mt-2 flex gap-y-2">
            <div v-if="partCount" class="relative min-w-0">
              <dt class="text-ink-muted">
                <UiBaseIcon :path="mdiFormatListNumbered" size="16" w="w-4" h="h-4" aria-hidden="true" />
                <span class="first-letter:uppercase">{{ t(partKey) }}</span>
              </dt>
              <dd class="text-ink">{{ formatNumber(partCount) }}</dd>
            </div>
            <div v-if="summary?.durationMs">
              <dt class="text-ink-muted">
                <UiBaseIcon :path="mdiClockOutline" size="16" w="w-4" h="h-4" aria-hidden="true" />
                <span class="first-letter:uppercase">{{ t('mediaEpisodes.duration') }}</span>
              </dt>
              <dd class="text-ink">{{ formatDuration(summary.durationMs) }}</dd>
            </div>
            <div v-if="summary?.speed">
              <dt class="text-ink-muted">
                <UiBaseIcon :path="mdiSpeedometer" size="16" w="w-4" h="h-4" aria-hidden="true" />
                <span class="first-letter:uppercase">{{ t('mediaEpisodes.speed') }}</span>
              </dt>
              <dd class="text-ink">{{ t('mediaEpisodes.charsPerMinute', { count: formatNumber(summary.speed) }) }}</dd>
            </div>
          </dl>
        </div>
      </div>
    </div>

    <!-- Footer: outside links and edit on the left, the two actions on the right. -->
    <div class="flex flex-col-reverse gap-2 border-t border-hairline pt-2.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
      <div
        v-if="hasFooterLinks(mediaInfo)"
        class="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-muted"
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
          v-if="!overview && user.isAdmin"
          type="button"
          class="inline-flex items-center gap-1 text-ink-muted hover:text-amber-300 transition-colors"
          @click.stop="emit('edit', mediaInfo)"
        >
          <UiBaseIcon :path="mdiPencilOutline" w="w-3.5" h="h-3.5" size="13" />
          <span>{{ $t('modalMediaEdit.editButton') }}</span>
        </button>
      </div>
      <div class="flex flex-wrap items-center gap-2 sm:ms-auto">
        <NuxtLink
          v-if="!overview && mediaEpisodesPath(mediaInfo)"
          data-testid="media-card-episodes-button"
          :to="localePath(mediaEpisodesPath(mediaInfo) ?? '')"
          class="nd-btn nd-btn-sm flex-auto text-ink sm:flex-none"
        >
          <UiBaseIcon :path="mdiFormatListNumbered" size="15" w="w-4" h="h-4" />
          <MediaCountLabel :media="mediaInfo" />
        </NuxtLink>
        <NuxtLink
          data-testid="media-overview-sentences"
          :to="localePath(mediaSentencesPath(mediaInfo))"
          class="nd-btn-accent nd-btn-sm flex-auto whitespace-nowrap sm:flex-none"
          @click="emit('select', 'list')"
        >
          <span>{{ t('mediaBrowse.stats.openSentences') }}</span>
          <UiBaseIcon :path="mdiArrowRight" w="w-4" h="h-4" size="16" />
        </NuxtLink>
      </div>
    </div>
  </article>
</template>

<style scoped>
.synopsis-more {
  background: linear-gradient(to right, transparent, var(--card-background) 1rem);
}


.media-figures {
  container-type: inline-size;
}

.media-figures dl {
  max-width: 52rem;
  column-gap: clamp(2rem, 5cqi, 3.5rem);
}

.media-figures dl > div {
  position: relative;
  display: flex;
  align-items: center;
  gap: 0.375rem;
  flex: 1 1 0;
  min-width: 0;
  min-height: 1.375rem;
}

.media-figures dt {
  display: inline-flex;
  align-items: center;
  gap: 0.375rem;
}

.media-figures dd {
  font-weight: 600;
}

@container (max-width: 44rem) {
  .media-figures dl {
    column-gap: 0.75rem;
    font-size: 0.8125rem;
  }
}

@container (min-width: 20rem) and (max-width: 38rem) {
  .figure-rows {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    column-gap: 0.625rem;
  }

  .figure-rows dl {
    margin-top: 0;
  }
}

@container (max-width: 24rem) {
  .media-figures dl {
    font-size: 0.75rem;
  }

  .media-figures dt {
    gap: 0.25rem;
  }
}

@container (max-width: 38rem) {
  .media-figures dl {
    flex-direction: column;
  }
}
</style>
