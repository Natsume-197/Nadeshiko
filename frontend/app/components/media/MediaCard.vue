<script setup lang="ts">
import { uniqueCoverage } from './uniqueCoverage';
import { onClickOutside, useResizeObserver } from '@vueuse/core';
import type { MediaSummaryFigures } from '#shared/utils/mediaSummary';
import { formatDuration } from '~/utils/episodePrep';
import { mediaDifficultyBand } from '~/utils/mediaDifficulty';
import type { Media } from '@brigadasos/nadeshiko-sdk';
import {
  mdiBookOpenOutline,
  mdiDotsHorizontal,
  mdiEye,
  mdiEyeOff,
  mdiInformationOutline,
  mdiMagnify,
  mdiOpenInNew,
  mdiPencilOutline,
  mdiStar,
  mdiStarOutline,
} from '@mdi/js';
import { userStore } from '@/stores/auth';
import { useVocabulary } from '~/composables/useVocabulary';
import { useMediaLabels } from '~/composables/useMediaLabels';
import { buildMediaPath, mediaBrowsePath, mediaSentencesPath } from '~/utils/routes';
import { useToastSuccess } from '~/utils/toast';

const props = defineProps<{
  mediaInfo: Media;
  overview?: boolean;
  summary?: MediaSummaryFigures;
  progress?: number;
  band?: 1 | 2 | 3;
  figures?: { kanji?: number; grammar: number };
}>();
const emit = defineEmits<{ edit: [media: Media]; select: [mode: string] }>();
const user = userStore();
const localePath = useLocalePath();
const { t, locale } = useI18n();
const { formatNumber } = useFormat();
const { mediaName, language } = useMediaName();
const { categoryLabel, mediaReleaseLabel, optionLabel } = useMediaLabels();
const options = ref<HTMLDetailsElement>();
onClickOutside(options, () => {
  if (options.value) options.value.open = false;
});
const { isFavorite, atCap: favoriteAtCap, toggleFavorite } = useFavoriteMedia();
const { isMediaHidden, toggleHideMedia } = useHiddenMedia();

const isFavorited = computed(() => isFavorite(props.mediaInfo.publicId));
const isHidden = computed(() => isMediaHidden(props.mediaInfo.publicId));

async function onToggleFavorite() {
  if (options.value) options.value.open = false;
  if (!user.isLoggedIn) {
    useLoginModal().openLoginModal('header');
    return;
  }
  const wasFavorite = isFavorited.value;
  const saved = await toggleFavorite(props.mediaInfo);
  if (!saved) return;
  useToastSuccess(
    t(wasFavorite ? 'accountSettings.account.mediaUnfavoritedToast' : 'accountSettings.account.mediaFavoritedToast', {
      name: mediaName(props.mediaInfo),
    }),
  );
}

async function onToggleHidden() {
  if (options.value) options.value.open = false;
  if (!user.isLoggedIn) {
    useLoginModal().openLoginModal('header');
    return;
  }
  const wasHidden = isHidden.value;
  const saved = await toggleHideMedia(props.mediaInfo);
  if (!saved) return;
  useToastSuccess(
    t(wasHidden ? 'accountSettings.account.mediaUnhiddenToast' : 'accountSettings.account.mediaHiddenToast', {
      name: mediaName(props.mediaInfo),
    }),
  );
}
const statsLink = computed(() => localePath(buildMediaPath(props.mediaInfo.slug) + '/stats'));
const expanded = ref(false);
const summary = computed(() => props.summary);

const synopsis = ref<HTMLElement | null>(null);
const synopsisId = useId();
const canExpand = ref(false);

function measureSynopsis() {
  const el = synopsis.value;
  if (el && !expanded.value) canExpand.value = el.scrollHeight > el.clientHeight + 1;
}

onMounted(measureSynopsis);
useResizeObserver(synopsis, measureSynopsis);
watch(
  () => props.mediaInfo.description,
  () => {
    expanded.value = false;
    nextTick(measureSynopsis);
  },
);
const { isEnabled: vocabEnabled, hasProfile: vocabHasProfile, mediaComprehension, mediaCoverage } = useVocabulary();

const comp = computed(() =>
  vocabEnabled.value && vocabHasProfile.value ? mediaComprehension.value[props.mediaInfo.publicId] : undefined,
);
/** The bars: in a list the ones that come for all its titles at once, and on its own page with its other figures. */
const coverage = computed(() => {
  if (!vocabEnabled.value || !vocabHasProfile.value) return undefined;
  const listed = props.overview ? undefined : mediaCoverage.value[props.mediaInfo.publicId];
  return listed ?? (comp.value?.totalRated ? comp.value : undefined);
});
const uniquePct = computed(() => uniqueCoverage(coverage.value));

function coverageFillClass(pct: number): string {
  if (pct >= 85) return 'bg-[#24735c] dark:bg-[#84c9a8]';
  if (pct >= 65) return 'bg-[#24735c]/80 dark:bg-[#84c9a8]/80';
  return 'bg-[#24735c]/55 dark:bg-[#84c9a8]/55';
}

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
    .filter((name): name is string => Boolean(name));

  const primary = mediaName(mediaInfo)?.trim().toLowerCase();
  if (mediaInfo.nameJa && mediaInfo.nameJa.trim().toLowerCase() !== primary) return mediaInfo.nameJa;
  const seen = new Set([primary]);
  return secondary
    .filter((name) => {
      const key = name.trim().toLowerCase();
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .join(' · ');
};

/** Audiobook and YouTube covers are square, so the card frames them square instead of as a poster. */
function hasSquareCover(mediaInfo: Media): boolean {
  return mediaInfo.category === 'AUDIOBOOK' || mediaInfo.category === 'YOUTUBE';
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

const decimal = computed(() => new Intl.NumberFormat(locale.value, { maximumFractionDigits: 1 }));

interface FigureRow {
  label: string;
  value: string;
  band?: 1 | 2 | 3;
  tooltip?: string;
  testId?: string;
}

const titleFigures = computed<FigureRow[][]>(() => {
  const media = props.mediaInfo;
  const wordCount = cardStat(media, 'wordCount');
  const uniqueWordCount = cardStat(media, 'uniqueWordCount');
  const characterCount = cardStat(media, 'characterCount');
  const average = cardStat(media, 'avgSentenceLength');

  const col1: FigureRow[] = [{ label: t('mediaBrowse.stats.sentences'), value: formatNumber(media.segmentCount ?? 0) }];
  if (wordCount != null) col1.push({ label: t('mediaBrowse.stats.wordCount'), value: formatNumber(wordCount) });
  if (uniqueWordCount != null) col1.push({ label: t('mediaBrowse.stats.uniqueWords'), value: formatNumber(uniqueWordCount) });

  const col2: FigureRow[] = [];
  if (characterCount != null) col2.push({ label: t('mediaBrowse.stats.characterCount'), value: formatNumber(characterCount) });
  if (media.episodeCount > 0) {
    const unitKey =
      media.category === 'AUDIOBOOK'
        ? 'animeList.chapters'
        : media.category === 'YOUTUBE'
          ? 'animeList.videos'
          : 'animeList.episodes';
    col2.push({ label: t(unitKey), value: formatNumber(media.episodeCount) });
  }
  if (average != null) col2.push({ label: t('mediaBrowse.stats.avgSentence'), value: decimal.value.format(average) });

  const col3: FigureRow[] = [];
  if (media.speechSpeed != null) {
    col3.push({
      label: t('mediaEpisodes.speed'),
      value: `${media.speechSpeed}/10`,
      band: speedBand.value,
      tooltip: speedTooltip.value,
      testId: 'media-card-speed',
    });
  }
  const activeDifficultyBand = difficultyBand.value ?? (props.overview ? props.band : undefined);
  if (activeDifficultyBand != null) {
    col3.push({
      label: t('mediaEpisodes.difficultyLabel'),
      value:
        media.difficultyScore != null
          ? `${decimal.value.format(media.difficultyScore)}/10`
          : t(`mediaInsights.band${activeDifficultyBand}`),
      band: activeDifficultyBand,
      tooltip: difficultyTooltip.value,
      testId: 'media-card-difficulty',
    });
  }
  const totalDurationMs = media.durationMs ?? summary.value?.durationMs;
  if (totalDurationMs && totalDurationMs > 0) {
    col3.push({ label: t('mediaEpisodes.duration'), value: formatDuration(totalDurationMs) });
  }

  return [col1, col2, col3].filter((col) => col.length > 0);
});

const difficultyBand = computed(() => mediaDifficultyBand(props.mediaInfo));

const difficultyTooltip = computed(() => {
  const band = difficultyBand.value;
  if (band == null) return undefined;
  return t('titleCard.difficultyTooltip', { level: t(`mediaInsights.band${band}`) });
});

const speedBand = computed<1 | 2 | 3 | undefined>(() => {
  const s = props.mediaInfo.speechSpeed;
  if (s == null) return undefined;
  if (s <= 3) return 1;
  if (s >= 8) return 3;
  return 2;
});

const speedTooltip = computed(() => {
  if (props.mediaInfo.speechSpeed == null) return undefined;
  const cpm = props.mediaInfo.charsPerMinute != null ? formatNumber(props.mediaInfo.charsPerMinute) : '—';
  return t('titleCard.speedTooltip', { cpm, category: categoryLabel(props.mediaInfo.category) });
});

const displayTags = computed(() => {
  const genres = props.mediaInfo.genres ?? [];
  const seen = new Set(genres.map((g) => g.trim().toLowerCase()));
  const tags = (props.mediaInfo.tags ?? []).filter((tag) => {
    const key = tag.trim().toLowerCase();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return { genres, tags };
});

const externalLinks = computed(() => {
  const ext = props.mediaInfo.externalIds;
  if (!ext) return [];
  const links: Array<{ key: string; label: string; href: string }> = [];
  if (ext.anilist) links.push({ key: 'anilist', label: t('animeList.anilistButton'), href: anilistAnimeUrl(ext.anilist) });
  if (ext.mal) links.push({ key: 'mal', label: t('animeList.malButton'), href: malAnimeUrl(ext.mal) });
  if (ext.tmdb) links.push({ key: 'tmdb', label: t('animeList.tmdbButton'), href: tmdbUrl(ext.tmdb, props.mediaInfo.airingFormat) });
  if (ext.imdb) links.push({ key: 'imdb', label: t('animeList.imdbButton'), href: imdbTitleUrl(ext.imdb) });
  if (ext.youtube) links.push({ key: 'youtube', label: t('animeList.youtubeButton'), href: youtubeChannelUrl(ext.youtube) });
  if (ext.asin) links.push({ key: 'asin', label: t('animeList.audibleButton'), href: audibleUrl(ext.asin) });
  return links;
});

function onEdit() {
  if (options.value) options.value.open = false;
  emit('edit', props.mediaInfo);
}
</script>

<template>
  <article
    class="title-sheet flex flex-col rounded-xl border border-hairline bg-card-background text-ink"
  >
    <div class="title-body grid items-start">
      <div class="title-media flex min-w-0 flex-col gap-2.5 text-xs tabular-nums">
        <NuxtLink
          :to="localePath(overview ? mediaSentencesPath(mediaInfo) : mediaBrowsePath(mediaInfo))"
          data-testid="media-card-cover"
          class="relative block w-full shrink-0 self-center overflow-hidden rounded-lg bg-surface-lift shadow-lg shadow-black/40 ring-1 ring-white/10"
          :class="hasSquareCover(mediaInfo) ? 'aspect-square' : 'aspect-[2/3]'"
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
          v-if="coverage && (!overview || user.isLoggedIn)"
          data-testid="media-card-coverage"
          class="flex w-full flex-col gap-2"
        >
          <div class="flex w-full flex-col gap-1">
            <div class="flex items-baseline justify-between gap-1.5">
              <span class="truncate text-ink-muted">{{ t('mediaEpisodes.coverage') }}</span>
              <span class="shrink-0 font-semibold text-ink">{{ decimal.format(coverage.knownWordPct) }}%</span>
            </div>
            <div class="h-1.5 w-full overflow-hidden rounded-full bg-black/10 dark:bg-white/15">
              <div
                data-testid="media-card-coverage-bar"
                class="h-full rounded-full"
                :class="coverageFillClass(coverage.knownWordPct)"
                :style="{ width: `${Math.min(100, coverage.knownWordPct)}%` }"
              />
            </div>
          </div>
          <div v-if="uniquePct !== undefined" class="flex w-full flex-col gap-1">
            <div class="flex items-baseline justify-between gap-1.5">
              <span class="truncate text-ink-muted">{{ t('titleCard.unique') }}</span>
              <span class="shrink-0 font-semibold text-ink">{{ decimal.format(uniquePct) }}%</span>
            </div>
            <div class="h-1.5 w-full overflow-hidden rounded-full bg-black/10 dark:bg-white/15">
              <div
                data-testid="media-card-unique-coverage-bar"
                class="h-full rounded-full"
                :class="coverageFillClass(uniquePct)"
                :style="{ width: `${Math.min(100, uniquePct ?? 0)}%` }"
              />
            </div>
          </div>
        </div>
      </div>

      <div class="title-copy flex min-w-0 flex-1 flex-col self-stretch">
        <header class="title-header flex items-start justify-between gap-2 pb-2">
          <div class="min-w-0">
            <div class="[overflow-wrap:anywhere]">
              <h1
                v-if="overview"
                data-testid="media-card-title"
                class="text-base font-semibold leading-snug tracking-tight sm:text-lg"
              >
                {{ mediaName(mediaInfo) }}
                <UiBaseIcon
                  v-if="isFavorited"
                  data-testid="media-card-favorite-badge"
                  :path="mdiStar"
                  size="15"
                  w="w-4"
                  h="h-4"
                  class="ms-0.5 inline-block align-[-2px] text-amber-500"
                  :title="t('accountSettings.account.favoriteMedia')"
                />
              </h1>
              <h2 v-else class="text-base font-semibold leading-snug tracking-tight sm:text-lg">
                <NuxtLink
                  :to="localePath(mediaBrowsePath(mediaInfo))"
                  class="hover:underline"
                  @click="emit('select', 'list')"
                >
                  <span lang="ja" data-testid="media-card-title">{{ mediaName(mediaInfo) }}</span>
                </NuxtLink>
                <UiBaseIcon
                  v-if="isFavorited"
                  data-testid="media-card-favorite-badge"
                  :path="mdiStar"
                  size="15"
                  w="w-4"
                  h="h-4"
                  class="ms-1 inline-block align-[-2px] text-amber-500"
                  :title="t('accountSettings.account.favoriteMedia')"
                />
              </h2>
              <p v-if="secondaryMediaNames(mediaInfo)" lang="ja" class="mt-0.5 text-xs text-ink-muted">
                {{ secondaryMediaNames(mediaInfo) }}
              </p>
            </div>
            <div class="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-ink-muted tabular-nums">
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
                <NuxtLink
                  :to="localePath({ path: '/media', query: { studio: mediaInfo.studio } })"
                  class="transition-colors hover:text-ink hover:underline"
                >
                  {{ mediaInfo.studio }}
                </NuxtLink>
              </template>
              <span
                v-if="isHidden"
                data-testid="media-card-hidden-badge"
                class="ms-1 inline-flex items-center gap-1 rounded bg-surface-lift px-1.5 py-0.5 text-[11px] font-medium text-ink-muted"
              >
                <UiBaseIcon :path="mdiEyeOff" size="12" w="w-3" h="h-3" />
                <span>{{ t('titleCard.hiddenInSearch') }}</span>
              </span>
            </div>
          </div>
          <div class="flex shrink-0 items-center text-ink-muted">
            <details ref="options" class="relative" @keydown.esc.prevent="options && (options.open = false)">
              <summary
                data-testid="media-card-more-button"
                class="cursor-pointer list-none rounded-md p-1.5 hover:bg-control-hover"
                :aria-label="t('titleCard.more')"
              >
                <UiBaseIcon :path="mdiDotsHorizontal" size="18" />
              </summary>
              <div
                data-testid="media-card-more-menu"
                class="absolute end-0 z-20 mt-1 min-w-44 overflow-hidden rounded-lg border border-hairline bg-card-background p-1 text-xs shadow-lg"
              >
                <button
                  type="button"
                  data-testid="media-card-favorite-action"
                  :disabled="favoriteAtCap && !isFavorited"
                  :title="favoriteAtCap && !isFavorited ? t('favoriteMedia.capReached') : undefined"
                  class="flex w-full items-center gap-2 whitespace-nowrap rounded-md px-2.5 py-2 text-start text-ink transition-colors hover:bg-control-hover disabled:opacity-40"
                  @click.stop="onToggleFavorite"
                >
                  <UiBaseIcon
                    :path="isFavorited ? mdiStar : mdiStarOutline"
                    size="15"
                    :class="isFavorited ? 'text-amber-500' : 'text-ink-muted'"
                  />
                  <span>{{ isFavorited ? t('searchpage.main.buttons.unfavoriteMedia') : t('searchpage.main.buttons.favoriteMedia') }}</span>
                </button>
                <button
                  type="button"
                  data-testid="media-card-hide-action"
                  class="flex w-full items-center gap-2 whitespace-nowrap rounded-md px-2.5 py-2 text-start text-ink transition-colors hover:bg-control-hover"
                  @click.stop="onToggleHidden"
                >
                  <UiBaseIcon
                    :path="isHidden ? mdiEye : mdiEyeOff"
                    size="15"
                    :class="isHidden ? 'text-brand' : 'text-ink-muted'"
                  />
                  <span>{{ isHidden ? t('titleCard.showInSearch') : t('titleCard.hideFromSearch') }}</span>
                </button>
                <template v-if="!overview && user.isAdmin">
                  <div class="my-1 border-t border-hairline" />
                  <button
                    type="button"
                    data-testid="media-card-edit-action"
                    class="flex w-full items-center gap-2 whitespace-nowrap rounded-md px-2.5 py-2 text-start text-ink transition-colors hover:bg-control-hover hover:text-amber-300"
                    @click.stop="onEdit"
                  >
                    <UiBaseIcon :path="mdiPencilOutline" size="15" class="text-ink-muted" />
                    <span>{{ t('modalMediaEdit.editButton') }}</span>
                  </button>
                </template>
              </div>
            </details>
          </div>
        </header>

        <div data-testid="media-card-info" class="title-figures" :class="{ 'is-three-col': titleFigures.length === 3 }">
          <dl v-for="(column, col) in titleFigures" :key="col" class="min-w-0">
            <div
              v-for="item in column"
              :key="item.label"
              :data-testid="item.testId"
              :tabindex="item.tooltip ? 0 : undefined"
              class="flex items-baseline justify-between gap-2 py-0.5"
              :class="item.tooltip ? 'group relative cursor-help outline-none' : undefined"
            >
              <dt class="text-ink-muted first-letter:uppercase">{{ item.label }}</dt>
              <dd
                class="text-end font-semibold tabular-nums"
                :class="item.tooltip ? 'underline decoration-dotted decoration-current/40 underline-offset-2' : undefined"
                :data-band="item.band"
              >
                {{ item.value }}
              </dd>
              <span
                v-if="item.tooltip"
                role="tooltip"
                class="pointer-events-none invisible absolute bottom-full end-0 z-30 mb-1.5 w-max max-w-56 rounded-lg border border-hairline bg-card-background px-2.5 py-1.5 text-[11px] font-normal leading-snug text-ink opacity-0 shadow-lg transition-opacity duration-150 group-hover:visible group-hover:opacity-100 group-focus-within:visible group-focus-within:opacity-100"
              >
                {{ item.tooltip }}
              </span>
            </div>
          </dl>
        </div>

        <div v-if="mediaInfo.description" class="relative mt-2 text-[13px] leading-snug text-ink">
          <p
            :id="synopsisId"
            ref="synopsis"
            data-testid="media-card-synopsis"
            class="[overflow-wrap:anywhere]"
            :class="expanded ? 'whitespace-pre-line' : 'line-clamp-3'"
          >{{ mediaInfo.description }}</p>
          <button
            v-if="canExpand"
            type="button"
            data-testid="media-card-read-more"
            class="mt-1 text-xs font-medium text-ink-muted transition-colors hover:text-ink hover:underline"
            :aria-controls="synopsisId"
            :aria-expanded="expanded"
            @click.stop="expanded = !expanded"
          >
            {{ expanded ? t('mediaBrowse.stats.viewLess') : t('mediaBrowse.stats.viewMore') }}
          </button>
        </div>

        <div
          v-if="displayTags.genres.length > 0 || displayTags.tags.length > 0"
          data-testid="media-card-tags"
          class="mt-2 flex flex-wrap items-center gap-1"
        >
          <NuxtLink
            v-for="genre in displayTags.genres.slice(0, 6)"
            :key="`g-${genre}`"
            :to="localePath({ path: '/media', query: { genre } })"
            class="rounded bg-surface-lift px-2 py-0.5 text-[11px] font-medium text-ink transition-colors hover:bg-control-hover"
          >
            {{ genre }}
          </NuxtLink>
          <NuxtLink
            v-for="tag in displayTags.tags.slice(0, 5)"
            :key="`t-${tag}`"
            :to="localePath({ path: '/media', query: { tag } })"
            class="rounded border border-hairline px-2 py-0.5 text-[11px] font-medium text-ink-muted transition-colors hover:border-ink-muted hover:text-ink"
          >
            {{ tag }}
          </NuxtLink>
          <span
            v-if="displayTags.tags.length > 5"
            class="px-1 text-[11px] text-ink-faint"
          >
            +{{ displayTags.tags.length - 5 }}
          </span>
        </div>

        <div class="mt-auto flex flex-wrap items-center justify-between gap-2 pt-3">
          <div
            v-if="externalLinks.length > 0"
            data-testid="media-card-external-links"
            class="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-ink-faint"
          >
            <template v-for="(link, idx) in externalLinks" :key="link.key">
              <span v-if="idx > 0" aria-hidden="true">·</span>
              <a
                :href="link.href"
                target="_blank"
                rel="noopener noreferrer"
                class="inline-flex items-center gap-0.5 transition-colors hover:text-ink"
              >
                <span>{{ link.label }}</span>
                <UiBaseIcon :path="mdiOpenInNew" w="w-3" h="h-3" size="11" />
              </a>
            </template>
          </div>

          <div class="title-actions ms-auto flex flex-wrap items-center justify-end gap-1.5">
            <NuxtLink
              v-if="!overview"
              data-testid="media-card-details-button"
              :to="localePath(mediaBrowsePath(mediaInfo))"
              class="nd-btn nd-btn-sm flex-auto whitespace-nowrap text-ink sm:flex-none"
              @click="emit('select', 'list')"
            >
              <UiBaseIcon :path="mdiInformationOutline" size="15" />
              <span>{{ t('titleCard.details') }}</span>
            </NuxtLink>
            <NuxtLink
              data-testid="media-overview-sentences"
              :to="localePath(mediaSentencesPath(mediaInfo))"
              class="nd-btn nd-btn-sm flex-auto whitespace-nowrap text-ink sm:flex-none"
              @click="emit('select', 'list')"
            >
              <UiBaseIcon :path="mdiMagnify" size="15" />
              <span>{{ t('mediaBrowse.stats.openSentences') }}</span>
            </NuxtLink>
            <NuxtLink :to="statsLink + '?tab=vocabulary'" class="nd-btn nd-btn-sm flex-auto whitespace-nowrap text-ink sm:flex-none">
              <UiBaseIcon :path="mdiBookOpenOutline" size="15" />{{ t('navbar.buttons.vocabulary') }}
            </NuxtLink>
          </div>
        </div>
      </div>
    </div>
  </article>
</template>

<style scoped>
.title-sheet {
  --sheet-x: 1rem;
  padding: 1rem var(--sheet-x);
}
.title-body {
  grid-template-columns: 11rem minmax(0, 1fr);
  gap: 1.25rem;
}
.title-figures {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  column-gap: clamp(1rem, 2.5vw, 2.25rem);
  font-size: .8125rem;
  line-height: 1.25rem;
  overflow-wrap: anywhere;
}
.title-figures.is-three-col {
  grid-template-columns: repeat(3, minmax(0, 1fr));
  column-gap: clamp(.875rem, 2vw, 1.5rem);
}
.title-figures [data-band='1'] { color: light-dark(#24735c, #84c9a8); }
.title-figures [data-band='2'] { color: light-dark(#8a5515, #deb16e); }
.title-figures [data-band='3'] { color: light-dark(#aa3940, #e7918a); }
.title-body [data-testid='media-card-synopsis'] { font-size: .8125rem; line-height: 1.45; }
.title-actions > a { min-height: 2rem; padding-inline: .625rem; font-size: .75rem; }
.title-actions .nd-btn { background: transparent; border: 1px solid var(--line); }
.title-actions .nd-btn:hover { background: var(--control); }
@media (max-width: 767px) {
  .title-sheet { --sheet-x: .875rem; padding: .875rem var(--sheet-x); }
  .title-body { grid-template-columns: minmax(6rem, 34%) minmax(0, 1fr); gap: .75rem; }
  .title-copy { display: contents; }
  .title-copy > :not(.title-header):not(.title-figures) { grid-column: 1 / -1; }
  .title-figures { grid-column: 1 / -1; grid-template-columns: repeat(2, minmax(0, 1fr)); font-size: .75rem; line-height: 1.125rem; }
  .title-figures dl > div { padding-block: .125rem; }
  .title-actions { width: 100%; padding-top: .25rem; }
  .title-actions > a { flex: 1 1 auto; min-height: 2.125rem; }
}
</style>
