<script setup lang="ts">
import { mdiLockOutline } from '@mdi/js';
import { formatDuration } from '~/utils/episodePrep';
import { OPERATOR_HUES } from '~/utils/searchPopover';

const props = defineProps<{
  episodes: {
    number: number;
    label: string;
    name?: string;
    prepPath: string;
    locked: boolean;
    next: boolean;
    seen: boolean;
    durationMs: number;
    coverage: number | null | undefined;
    uniquePct?: number | null;
    sentencePct?: number | null;
    sentenceI1Pct?: number | null;
    sentenceLocked?: boolean;
    segments?: number | null;
    words?: number | null;
    uniqueWords?: number | null;
    charsPerMinute?: number | null;
  }[];
  showCoverage: boolean;
}>();

const openSource = usePrepOpenSource();
const { t, locale } = useI18n();
const localePath = useLocalePath();
const { formatNumber } = useFormat();
const coverageFormat = computed(() => new Intl.NumberFormat(locale.value, { maximumFractionDigits: 1 }));

const hasCoverage = computed(() => props.episodes.some((r) => r.coverage != null));
const hasUnique = computed(() => props.episodes.some((r) => r.uniquePct != null));
const hasSentences = computed(() =>
  props.episodes.some((r) => r.sentencePct != null || r.sentenceLocked || r.segments != null),
);
const hasDuration = computed(() => props.episodes.some((r) => r.durationMs > 0));
const hasWords = computed(() => props.episodes.some((r) => r.words != null));
const hasDistinct = computed(() => props.episodes.some((r) => r.uniqueWords != null));
const hasSpeed = computed(() => props.episodes.some((r) => r.charsPerMinute != null && r.charsPerMinute > 0));

const gridStyle = computed(() => {
  const cols = ['minmax(0, 1fr)'];
  if (hasCoverage.value) cols.push('6.75rem');
  if (hasUnique.value) cols.push('3.75rem');
  if (hasSentences.value) cols.push('6.25rem');
  if (hasDuration.value) cols.push('4.25rem');
  if (hasWords.value) cols.push('4rem');
  if (hasDistinct.value) cols.push('4rem');
  if (hasSpeed.value) cols.push('6.75rem');
  return { '--ep-cols': cols.join(' ') };
});
</script>

<template>
  <div data-testid="media-episodes-list" class="tabular-nums" :style="gridStyle">
    <div
      class="ep-grid mb-2 hidden items-center gap-x-3 px-4 text-[11px] font-medium text-ink-faint lg:grid"
      aria-hidden="true"
    >
      <span class="text-start">{{ t('animeList.episodes') }}</span>
      <span v-if="hasCoverage" class="text-end">{{
        t(showCoverage ? 'mediaEpisodes.coverage' : 'mediaInsights.estimated')
      }}</span>
      <span v-if="hasUnique" class="text-end">{{ t('mediaEpisodes.unique') }}</span>
      <span v-if="hasSentences" class="text-end">{{ t('mediaBrowse.stats.sentences') }}</span>
      <span v-if="hasDuration" class="text-end">{{ t('mediaEpisodes.duration') }}</span>
      <span v-if="hasWords" class="text-end">{{ t('mediaBrowse.stats.wordCount') }}</span>
      <span v-if="hasDistinct" class="text-end">{{ t('mediaEpisodes.distinct') }}</span>
      <span v-if="hasSpeed" class="text-end">{{ t('mediaEpisodes.speed') }}</span>
    </div>

    <ul class="flex flex-col gap-1.5">
      <li
        v-for="row in episodes"
        :key="row.number"
        data-testid="media-episodes-row"
        :data-episode="row.number"
        :data-locked="row.locked ? 'true' : undefined"
      >
        <NuxtLink
          :to="row.prepPath"
          data-testid="media-episodes-link"
          class="ep-grid flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-lg border border-hairline bg-card-background px-4 py-3 text-xs transition-colors hover:border-ink-muted/50 hover:bg-control-hover lg:grid"
          @click="openSource = 'list'"
        >
          <div class="min-w-0 flex-1 basis-40 lg:basis-auto">
            <div class="flex flex-wrap items-center gap-2">
              <span class="text-sm font-medium text-ink">{{ row.label }}</span>
              <span
                v-if="row.next"
                data-testid="media-episodes-next"
                class="rounded-md bg-surface-lift px-1.5 py-0.5 text-[10px] font-semibold uppercase text-ink"
              >
                {{ $t('mediaEpisodes.next') }}
              </span>
              <span
                v-else-if="row.seen"
                data-testid="media-episodes-seen"
                class="rounded-md bg-surface-lift px-1.5 py-0.5 text-[10px] font-semibold uppercase text-ink-muted"
              >
                {{ $t('mediaEpisodes.seen') }}
              </span>
            </div>
            <p v-if="row.name && row.name !== row.label" class="mt-0.5 truncate text-xs text-ink-muted">
              {{ row.name }}
            </p>
          </div>

          <div v-if="hasCoverage" class="flex items-center justify-end gap-2">
            <template v-if="row.coverage != null">
              <span data-testid="media-episodes-pct" class="font-semibold text-ink">
                {{ coverageFormat.format(row.coverage) }}%
              </span>
              <span class="h-1.5 w-10 shrink-0 overflow-hidden rounded-full bg-surface-lift" aria-hidden="true">
                <span
                  class="block h-full rounded-full"
                  :style="{ width: `${Math.min(100, row.coverage)}%`, backgroundColor: '#6ea0b5' }"
                />
              </span>
            </template>
            <span v-else class="text-ink-faint">—</span>
          </div>

          <div v-if="hasUnique" class="hidden text-end text-ink-muted lg:block">
            {{ row.uniquePct != null ? `${coverageFormat.format(row.uniquePct)}%` : '—' }}
          </div>

          <div v-if="hasSentences" class="hidden items-center justify-end gap-2 lg:flex">
            <template v-if="row.sentencePct != null">
              <span class="font-semibold text-ink">{{ row.sentencePct }}%</span>
              <span class="flex h-1.5 w-10 shrink-0 overflow-hidden rounded-full bg-surface-lift" aria-hidden="true">
                <span class="block h-full" :style="{ width: `${Math.min(100, row.sentencePct)}%`, backgroundColor: '#52b788' }" />
                <span
                  v-if="row.sentenceI1Pct"
                  class="block h-full"
                  :style="{ width: `${Math.min(100 - row.sentencePct, row.sentenceI1Pct)}%`, backgroundColor: '#6ea0b5' }"
                />
              </span>
            </template>
            <NuxtLink
              v-else-if="row.sentenceLocked"
              :to="localePath('/plus')"
              :style="{ '--op': OPERATOR_HUES.grammar }"
              data-testid="media-episodes-sentence-plus"
              class="inline-flex items-center gap-1 rounded bg-[color-mix(in_srgb,var(--op)_16%,transparent)] px-1.5 py-0.5 text-[11px] font-semibold text-[color-mix(in_srgb,var(--op)_45%,var(--ink))] transition-colors hover:bg-[color-mix(in_srgb,var(--op)_26%,transparent)]"
              @click.stop
            >
              <UiBaseIcon :path="mdiLockOutline" size="11" w="w-3" h="h-3" />
              <span>Plus</span>
            </NuxtLink>
            <span v-else-if="row.segments != null" class="text-ink-muted">{{ formatNumber(row.segments) }}</span>
            <span v-else class="text-ink-faint">—</span>
          </div>

          <div v-if="hasDuration" class="text-end text-ink-muted">
            {{ row.durationMs ? formatDuration(row.durationMs) : '—' }}
          </div>

          <div v-if="hasWords" class="hidden text-end text-ink-muted lg:block">
            {{ row.words != null ? formatNumber(row.words) : '—' }}
          </div>

          <div v-if="hasDistinct" class="hidden text-end text-ink-muted lg:block">
            {{ row.uniqueWords != null ? formatNumber(row.uniqueWords) : '—' }}
          </div>

          <div v-if="hasSpeed" class="hidden text-end text-ink-muted lg:block">
            {{
              row.charsPerMinute
                ? t('mediaEpisodes.charsPerMinute', { count: formatNumber(row.charsPerMinute) })
                : '—'
            }}
          </div>
        </NuxtLink>
      </li>
    </ul>
  </div>
</template>

<style scoped>
@media (min-width: 1024px) {
  .ep-grid {
    grid-template-columns: var(--ep-cols);
  }
}
</style>
