<script setup lang="ts">
import { mdiArrowRight, mdiCreation, mdiInformationOutline } from '@mdi/js';
import { estimateSentenceBuckets, type SentenceBuckets } from '~/utils/episodePlan';
import { OPERATOR_HUES } from '~/utils/searchPopover';
import { rememberVocabularyTitle } from '~/utils/ankiSearchReturn';

const props = defineProps<{
  report: { totalRated: number; readable: number; buckets?: SentenceBuckets; isSample?: boolean } | null;
  mediaTitle?: string;
  signedIn: boolean;
  profile: boolean;
  base?: number;
  unlocked?: number;
  pending?: boolean;
  failed?: boolean;
  titleOverview?: boolean;
  canPractice: boolean;
}>();
const emit = defineEmits<{
  login: [];
  reload: [];
  openLevel: [level: 0 | 1 | 2 | 3];
}>();
const localePath = useLocalePath();
const { t } = useI18n();
const { formatNumber } = useFormat();
const helpId = useId();
const helpOpen = ref(false);
const report = computed(() => props.report);
const isLockedPreview = computed(() => !report.value);
const hasSentences = computed(() => Boolean(report.value?.totalRated));
const liveReadable = computed(() => {
  if (!report.value) return 0;
  return Math.min(report.value.totalRated, report.value.readable + (props.unlocked ?? 0));
});

// Use the exact count, including words just marked known, never the rounded chart or a preview.
const liveI1 = computed(() => Math.max(0, (report.value?.buckets?.i1 ?? 0) - (props.unlocked ?? 0)));
const showPractice = computed(() => !props.titleOverview && props.canPractice && hasSentences.value && liveI1.value > 0);

const exampleBuckets = { i0: 38, i1: 24, i2: 18, i3Plus: 20 };

const activeBuckets = computed(() => {
  if (hasSentences.value && report.value) {
    const total = Math.max(1, report.value.totalRated);
    const b = report.value.buckets;
    if (b) {
      const shift = Math.min(b.i1, props.unlocked ?? 0);
      const i0 = Math.min(total, b.i0 + shift);
      return {
        i0: (i0 / total) * 100,
        i1: (liveI1.value / total) * 100,
        i2: (b.i2 / total) * 100,
        i3Plus: (b.i3Plus / total) * 100,
      };
    }
    const i0 = (liveReadable.value / total) * 100;
    return { i0, i1: 0, i2: 0, i3Plus: Math.max(0, 100 - i0) };
  }
  return report.value ? estimateSentenceBuckets(props.base ?? 0) : exampleBuckets;
});

const pctInt = (v: number) => Math.round(v) + '%';

const bucketCounts = computed(() => {
  if (!hasSentences.value || !report.value) return null;
  const b = report.value.buckets;
  if (!b) return null;
  const shift = Math.min(b.i1, props.unlocked ?? 0);
  return {
    i0: Math.min(report.value.totalRated, b.i0 + shift),
    i1: liveI1.value,
    i2: b.i2,
    i3Plus: b.i3Plus,
  };
});

const bucketItems = computed(() => [
  { level: 0 as const, label: 'i+0', pct: activeBuckets.value.i0, count: bucketCounts.value?.i0, color: 'light-dark(#2e7d63,#52b788)' },
  { level: 1 as const, label: 'i+1', pct: activeBuckets.value.i1, count: bucketCounts.value?.i1, color: 'light-dark(#527988,#6ea0b5)' },
  { level: 2 as const, label: 'i+2', pct: activeBuckets.value.i2, count: bucketCounts.value?.i2, color: 'light-dark(#7a899d,#7889a0)' },
  { level: 3 as const, label: 'i+3+', pct: activeBuckets.value.i3Plus, count: bucketCounts.value?.i3Plus, color: props.titleOverview ? 'light-dark(#d3d6dc,#393939)' : 'light-dark(#9c8eaf,#a18cb3)' },
]);
const reachablePct = computed(() => Math.min(100, activeBuckets.value.i0 + activeBuckets.value.i1));
</script>

<template>
  <section
    id="study-plan"
    :data-testid="titleOverview ? 'media-sentence-breakdown' : 'episode-plan'"
    :style="{ '--op': OPERATOR_HUES.grammar }"
    class="breakdown-sheet mt-3.5 scroll-mt-20 rounded-xl border border-hairline bg-card-background text-ink"
  >
    <div
      v-if="titleOverview && report && !pending && !failed"
      data-testid="media-card-breakdown"
      class="flex flex-col gap-4 sm:flex-row sm:items-center sm:gap-6"
    >
      <output
        v-if="hasSentences"
        class="flex shrink-0 flex-row items-baseline justify-between gap-4 border-b border-hairline pb-3 tabular-nums sm:w-52 sm:flex-col sm:justify-center sm:gap-2 sm:border-b-0 sm:border-e sm:pb-0 sm:pe-5"
      >
        <div>
          <div
            class="text-2xl font-bold leading-none tracking-tight sm:text-[1.75rem]"
            style="color:light-dark(#2e7d63,#52b788)"
          >
            {{ pctInt(activeBuckets.i0) }}
          </div>
          <div class="mt-1 text-xs text-ink-muted">{{ t('episodePlan.bucket0') }}</div>
        </div>
        <div v-if="activeBuckets.i1 > 0" class="text-end text-xs sm:text-start">
          <strong class="font-semibold text-ink">{{ pctInt(reachablePct) }}</strong>
          <span class="ms-1 text-ink-muted">{{ t('episodePlan.reachable') }}</span>
        </div>
      </output>

      <div class="min-w-0 flex-1">
        <h2 class="text-sm font-semibold tracking-tight text-ink sm:text-[0.9375rem]">{{ t('episodePlan.title') }}</h2>
        <fieldset
          class="mt-3 flex h-2.5 w-full min-w-0 gap-px overflow-hidden rounded-full"
          :aria-label="bucketItems.map((b) => `${b.label} ${pctInt(b.pct)}`).join(', ')"
        >
          <template v-for="item in bucketItems" :key="item.level">
            <button
              v-if="item.pct > 0"
              type="button"
              :data-testid="`episode-plan-level-${item.level}-bar`"
              class="h-full cursor-pointer transition-[width,filter] duration-300 hover:brightness-115"
              :style="{ width: `${item.pct}%`, background: item.color }"
              :aria-label="`${item.label} ${pctInt(item.pct)}`"
              @click="emit('openLevel', item.level)"
            />
            <div
              v-else
              class="h-full transition-[width] duration-300"
              :style="{ width: `${item.pct}%`, background: item.color }"
            />
          </template>
        </fieldset>
        <div class="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs tabular-nums">
          <template v-for="item in bucketItems" :key="item.level">
            <button
              v-if="item.pct > 0"
              type="button"
              :data-testid="`episode-plan-level-${item.level}`"
              class="inline-flex cursor-pointer items-center gap-1.5 py-0.5 font-medium text-ink transition-colors hover:underline"
              @click="emit('openLevel', item.level)"
            >
              <span class="size-2 rounded-full" :style="{ background: item.color }" aria-hidden="true" />
              <span class="font-semibold">{{ item.label }}</span>
              <span class="text-ink-muted">{{ pctInt(item.pct) }}</span>
              <span v-if="item.count != null" class="text-[11px] text-ink-faint">({{ formatNumber(item.count) }})</span>
            </button>
            <span v-else class="inline-flex items-center gap-1.5 py-0.5 font-medium text-ink">
              <span class="size-2 rounded-full" :style="{ background: item.color }" aria-hidden="true" />
              <span class="font-semibold">{{ item.label }}</span>
              <span class="text-ink-muted">{{ pctInt(item.pct) }}</span>
              <span v-if="item.count != null" class="text-[11px] text-ink-faint">({{ formatNumber(item.count) }})</span>
            </span>
          </template>
        </div>
      </div>
    </div>

    <template v-else>
    <header class="flex flex-wrap justify-between gap-2" :class="titleOverview || !report ? 'items-start' : 'items-center'">
      <div class="min-w-0">
        <div class="flex flex-wrap items-center gap-2">
          <h2 class="text-sm font-semibold tracking-tight text-ink sm:text-[0.9375rem]">{{ t('episodePlan.title') }}</h2>
          <span v-if="report?.isSample" class="rounded bg-surface-lift px-2 py-0.5 text-[11px] font-semibold text-ink-muted">
            {{ t('episodePlan.sample') }}
          </span>
          <span
            v-else-if="isLockedPreview"
            class="inline-flex items-center gap-1 rounded bg-[color-mix(in_srgb,var(--op)_16%,transparent)] px-2 py-0.5 text-[11px] font-semibold text-[color-mix(in_srgb,var(--op)_45%,var(--ink))]"
          >
            <UiBaseIcon :path="mdiCreation" size="11" w="w-3" h="h-3" />
            <span>Plus</span>
          </span>
        </div>
        <p v-if="!report && !pending && !failed" class="mt-1 text-xs text-ink-muted">
          {{ t(titleOverview ? 'mediaBrowse.stats.breakdownTooltip' : 'episodePlan.guess') }}
        </p>
      </div>

      <!-- Search-bar Plus style CTA (same color-mix + mdiCreation treatment as SearchCommandMenu) -->
      <div v-if="isLockedPreview && !pending && !failed" class="flex shrink-0 flex-wrap items-center gap-1.5">
        <button
          v-if="!signedIn"
          data-testid="episode-plan-login"
          type="button"
          class="nd-btn nd-btn-sm text-xs text-ink"
          @click="emit('login')"
        >
          {{ t('episodePrep.signIn') }}
        </button>
        <NuxtLink
          v-else-if="!profile"
          class="nd-btn nd-btn-sm text-xs text-ink"
          :to="localePath('/tools/vocabulary?from=media')"
          @click="rememberVocabularyTitle(mediaTitle)"
        >
          {{ t('episodePlan.setup') }}
        </NuxtLink>
        <NuxtLink
          data-testid="episode-plan-plus"
          class="inline-flex h-7 items-center justify-center gap-1.5 rounded-md bg-[color-mix(in_srgb,var(--op)_18%,transparent)] px-2.5 text-xs font-semibold text-[color-mix(in_srgb,var(--op)_45%,var(--ink))] transition-colors hover:bg-[color-mix(in_srgb,var(--op)_28%,transparent)] focus-visible:outline-2 motion-reduce:transition-none"
          :to="localePath('/plus')"
        >
          <UiBaseIcon :path="mdiCreation" size="14" w="w-3.5" h="h-3.5" />
          <span>{{ t('episodePlan.upgrade') }}</span>
        </NuxtLink>
      </div>

      <div v-else-if="report && !pending && !failed" class="flex min-w-0 flex-wrap items-center gap-2.5">
        <output v-if="hasSentences" class="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 font-semibold tabular-nums"
          :class="titleOverview ? 'text-sm' : 'text-lg'">
          <span class="inline-flex items-baseline gap-1.5">
            <span style="color:light-dark(#2e7d63,#52b788)">{{ pctInt(activeBuckets.i0) }}</span>
            <span class="text-xs font-normal text-ink-muted">({{ liveReadable }}/{{ report.totalRated }})</span>
          </span>
          <span v-if="titleOverview && activeBuckets.i1 > 0" class="inline-flex items-baseline gap-1 text-xs font-normal text-ink-muted">
            <span aria-hidden="true">·</span>
            <strong class="font-semibold text-ink">{{ pctInt(reachablePct) }}</strong>
            <span>{{ t('episodePlan.reachable') }}</span>
          </span>
        </output>
        <NuxtLink
          v-if="report.isSample"
          data-testid="episode-plan-plus"
          class="inline-flex h-7 items-center justify-center gap-1.5 rounded-md bg-[color-mix(in_srgb,var(--op)_18%,transparent)] px-2.5 text-xs font-semibold text-[color-mix(in_srgb,var(--op)_45%,var(--ink))] transition-colors hover:bg-[color-mix(in_srgb,var(--op)_28%,transparent)] focus-visible:outline-2 motion-reduce:transition-none"
          :to="localePath('/plus')"
        >
          <UiBaseIcon :path="mdiCreation" size="14" w="w-3.5" h="h-3.5" />
          <span>{{ t('episodePlan.upgrade') }}</span>
        </NuxtLink>
      </div>
    </header>

    <p v-if="pending" role="status" class="mt-2 pb-3 text-xs text-ink-muted">…</p>
    <p v-else-if="failed" class="mt-2 pb-3 text-xs">
      {{ t('episodePrep.unavailable') }}
      <button type="button" class="nd-btn nd-btn-sm ms-2" @click="emit('reload')">{{ t('episodePrep.retry') }}</button>
    </p>

    <div v-else :data-testid="titleOverview && report ? 'media-card-breakdown' : undefined">
      <div class="mt-2.5" :aria-hidden="isLockedPreview || undefined" :class="{ 'opacity-70': isLockedPreview }">
        <p v-if="isLockedPreview" class="mb-1 text-[11px] font-medium text-ink-muted">{{ t('support.shared.example') }}</p>
        <fieldset
          class="flex min-w-0 w-full overflow-hidden rounded-full"
          :class="titleOverview ? 'h-2 gap-px' : 'h-2.5 gap-0.5'"
          :aria-label="bucketItems.map((b) => `${b.label} ${pctInt(b.pct)}`).join(', ')"
        >
          <template v-for="item in bucketItems" :key="item.level">
            <button
              v-if="report && item.pct > 0"
              type="button"
              :data-testid="`episode-plan-level-${item.level}-bar`"
              class="h-full cursor-pointer transition-[width,filter] duration-300 hover:brightness-115"
              :style="{ width: `${item.pct}%`, background: item.color }"
              :aria-label="`${item.label} ${pctInt(item.pct)}`"
              @click="emit('openLevel', item.level)"
            />
            <div
              v-else
              class="h-full transition-[width] duration-300"
              :style="{ width: `${item.pct}%`, background: item.color }"
            />
          </template>
        </fieldset>

        <div class="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-xs tabular-nums sm:grid-cols-4">
          <template v-for="item in bucketItems" :key="item.level">
            <button
              v-if="report && item.pct > 0"
              type="button"
              :data-testid="`episode-plan-level-${item.level}`"
              class="inline-flex min-h-7 cursor-pointer items-center gap-1.5 rounded px-1 font-medium text-ink transition-colors hover:bg-surface-lift"
              @click="emit('openLevel', item.level)"
            >
              <span
                class="size-2 rounded-full"
                :style="{ background: item.color }"
                aria-hidden="true"
              />
              <span class="font-semibold">{{ item.label }}</span>
              <span class="text-ink-muted">{{ pctInt(item.pct) }}</span>
            </button>
            <span
              v-else
              class="inline-flex min-h-7 items-center gap-1.5 px-1 font-medium text-ink"
            >
              <span
                class="size-2 rounded-full"
                :style="{ background: item.color }"
                aria-hidden="true"
              />
              <span class="font-semibold">{{ item.label }}</span>
              <span class="text-ink-muted">{{ pctInt(item.pct) }}</span>
            </span>
          </template>
        </div>
      </div>

      <div v-if="!titleOverview" class="mt-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
        <template v-if="showPractice">
          <button
            type="button"
            data-testid="practice-i1"
            class="inline-flex h-7 items-center gap-1 rounded-md border border-hairline px-2.5 text-start text-xs font-medium text-ink transition-colors hover:bg-control-hover"
            @click="emit('openLevel', 1)"
          >
            {{ t('episodePlan.practiceI1', { count: formatNumber(liveI1) }, liveI1) }}
            <UiBaseIcon :path="mdiArrowRight" size="13" w="w-3.5" h="h-3.5" class="shrink-0 text-ink-muted" />
          </button>
          <div class="relative shrink-0">
            <button
              type="button"
              class="inline-flex size-7 items-center justify-center rounded text-ink-muted hover:text-ink"
              :aria-label="t('episodePlan.levelHelp')"
              :aria-expanded="helpOpen"
              :aria-controls="helpId"
              @click="helpOpen = !helpOpen"
              @blur="helpOpen = false"
              @keydown.esc="helpOpen = false"
            >
              <UiBaseIcon :path="mdiInformationOutline" size="15" />
            </button>
            <p v-show="helpOpen" :id="helpId" role="status"
              class="absolute bottom-full end-0 z-10 mb-1 w-56 rounded-lg border border-hairline bg-surface p-3 text-xs text-ink shadow-lg">
              {{ t('episodePlan.inExplain') }}
            </p>
          </div>
        </template>
        <p v-else class="text-[11px] text-ink-faint">{{ t('episodePlan.inExplain') }}</p>
      </div>
    </div>
    </template>
  </section>
</template>

<style scoped>
.breakdown-sheet {
  --sheet-x: 1.25rem;
  padding: 1rem var(--sheet-x);
}
@media (max-width: 767px) {
  .breakdown-sheet {
    --sheet-x: 1rem;
    padding: 0.875rem var(--sheet-x);
  }
}
</style>
