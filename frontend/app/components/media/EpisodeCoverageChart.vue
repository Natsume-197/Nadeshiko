<script setup lang="ts">
import { useMediaQuery } from '@vueuse/core';
import type { EpisodeStats } from '~~/server/api/media/episode-stats/[publicId].get';
import { formatDuration } from '~/utils/episodePrep';

export interface Episode {
  number: number;
  label: string;
  name: string;
  locked: boolean;
  prepPath: string;
  durationMs: number;
  pct: number | null;
  uniquePct: number | null;
  figures: EpisodeStats | null;
}

const props = defineProps<{
  episodes: Episode[];
  category: string;
  personal: boolean;
  compact?: boolean;
  statsPath?: string;
  start?: number;
  size?: number;
  titleCoverage?: number;
}>();

const { t, locale } = useI18n();
const { formatNumber } = useFormat();
const gradient = useId();
const sage = '#52b788';
const warmAmber = '#e5a13e';
const warmCoral = '#e06c50';
const levels = ['k1000', 'k3000', 'k5000', 'k10000'] as const;
type Level = 'mine' | (typeof levels)[number];
const selection = ref<Level>();
const showUnique = ref(false);

const heading = computed(() =>
  t(
    props.category === 'AUDIOBOOK'
      ? 'coverageChart.chapters'
      : props.category === 'YOUTUBE'
        ? 'coverageChart.videos'
        : 'coverageChart.episodes',
  ),
);
const shortTitle = computed(() =>
  t(
    props.category === 'AUDIOBOOK'
      ? 'mediaInsights.perChapter'
      : props.category === 'YOUTUBE'
        ? 'mediaInsights.perVideo'
        : 'mediaInsights.perEpisode',
  ),
);

const ordered = computed(() => [...props.episodes].sort((a, b) => a.number - b.number));
const mobile = useMediaQuery('(max-width: 767px)', { ssrWidth: 1024 });
const blockSize = computed(() => props.size ?? (mobile.value ? (props.compact ? 12 : 10) : 25));
const anchor = ref(0);
const blocks = computed(() => {
  const rows = ordered.value;
  const size = blockSize.value;
  return Array.from({ length: Math.ceil(rows.length / size) }, (_, i) => {
    const start = i * size;
    const end = Math.min(start + size, rows.length);
    const first = rows[start]!.number;
    const last = rows[end - 1]!.number;
    const range = first === last ? String(first) : `${first}–${last}`;
    return {
      value: start,
      label: t('coverageChart.range', { range, total: rows.length }),
      width: `${((end - start) * 100) / rows.length}%`,
    };
  });
});
const page = computed(() =>
  Math.min(Math.floor((props.start ?? anchor.value) / blockSize.value), blocks.value.length - 1),
);
const offset = computed(() => blocks.value[page.value]?.value ?? 0);

function value(row: Episode, level: Level) {
  if (level === 'mine') return props.personal ? row.pct : null;
  return row.figures?.words ? (row.figures.estimates?.[level] ?? null) : null;
}

const options = computed(() => {
  const choices: Level[] = ['mine', ...levels];
  return choices
    .filter((key) => ordered.value.filter((row) => value(row, key) != null).length >= 2)
    .map((key) => ({
      value: key,
      label:
        key === 'mine'
          ? t('coverageChart.mine')
          : t('coverageChart.words', { count: formatNumber(Number(key.slice(1))) }),
    }));
});

const mode = computed(() => {
  const keys = options.value.map((option) => option.value);
  if (props.compact) return props.personal ? 'mine' : 'k1000';
  if (selection.value && keys.includes(selection.value)) return selection.value;
  return keys.includes('mine') ? 'mine' : keys.includes('k5000') ? 'k5000' : keys[0];
});

const numbers = computed(() => new Intl.NumberFormat(locale.value, { maximumFractionDigits: 0 }));
const pct = (n: number) => `${numbers.value.format(Math.round(n))}%`;

const fullSeries = computed(() => {
  const key = mode.value;
  if (!key || !options.value.some((option) => option.value === key)) return null;
  const rows = ordered.value.map((row, index) => ({
    ...row,
    index,
    amount: value(row, key),
    unique: key === 'mine' ? row.uniquePct : null,
  }));
  const points = rows.filter((row): row is typeof row & { amount: number } => row.amount != null);
  const average = points.reduce((sum, p) => sum + p.amount, 0) / points.length;
  const high = points.reduce((a, b) => (a.amount >= b.amount ? a : b));
  const low = points.reduce((a, b) => (a.amount <= b.amount ? a : b));
  const unique = points.flatMap((p) => (p.unique == null ? [] : [p.unique]));
  const hasUnique = unique.length >= 2;
  const drawUnique = !props.compact && showUnique.value && hasUnique;
  const range = [low.amount, high.amount, average, ...(drawUnique ? unique : [])];
  const min = Math.min(...range);
  const max = Math.max(...range);
  const step = [2, 5, 10, 15, 20, 25].find((s) => Math.ceil(max / s) - Math.floor(min / s) <= 4) ?? 25;
  const bottom = Math.max(0, Math.min(100 - step * 4, Math.round((min + max) / 2 / step - 2) * step));
  const ticks = Array.from({ length: 5 }, (_, i) => bottom + step * (4 - i));
  const y = (v: number) => 100 - ((v - bottom) * 25) / step;
  const xPos = (i: number, len: number) => (len > 1 ? (i * 100) / (len - 1) : 50);
  function path(slice: typeof rows, field: 'amount' | 'unique', fill = false) {
    let d = '';
    for (const [i, row] of slice.entries()) {
      const n = row[field];
      if (n == null || row.amount == null) continue;
      const prev = slice[i - 1];
      const next = slice[i + 1];
      const start = prev?.amount == null || prev[field] == null;
      const end = next?.amount == null || next[field] == null;
      const left = xPos(i, slice.length);
      d += (start ? (fill ? `M${left} 100L` : 'M') : 'L') + `${left} ${y(n)}`;
      if (end && fill) d += `L${left} 100Z`;
    }
    return d;
  }
  return { key, rows, average, high, low, hasUnique, drawUnique, ticks, y, xPos, path, trend: path(rows, 'amount') };
});

const chart = computed(() => {
  const series = fullSeries.value;
  if (!series) return null;
  const start = offset.value;
  const rows = series.rows.slice(start, start + blockSize.value);
  const points = rows.filter((row): row is typeof row & { amount: number } => row.amount != null);
  return {
    ...series,
    points,
    count: rows.length,
    x: (index: number) => series.xPos(index - start, rows.length),
    line: series.path(rows, 'amount'),
    area: series.path(rows, 'amount', true),
    secondary: series.drawUnique ? series.path(rows, 'unique') : '',
  };
});

const plot = ref<HTMLElement>();
const active = ref<number>();
const cursor = ref(0);
const tooltipLeft = computed(() =>
  cursor.value > 250 ? `${cursor.value - 240}px` : `min(${cursor.value + 16}px, max(0px, 100% - 14rem))`,
);
const lastInspected = ref<number>();
const focused = computed(() => chart.value?.points.find((p) => p.number === active.value));

function inspect(number: number, event: Event) {
  if (!plot.value) return;
  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
  cursor.value = rect.left + rect.width / 2 - plot.value.getBoundingClientRect().left;
  lastInspected.value = number;
  active.value = number;
}

let previewTap = false;
function touch(number: number, event: PointerEvent) {
  previewTap = event.pointerType === 'touch' && active.value !== number;
  if (previewTap) inspect(number, event);
}
function follow(event: MouseEvent) {
  if (previewTap && event.detail) event.preventDefault();
  previewTap = false;
}

watch([mode, offset, blockSize], () => {
  active.value = undefined;
  lastInspected.value = undefined;
});

const detail = computed(
  () => chart.value?.points.find((p) => p.number === lastInspected.value) ?? chart.value?.points[0],
);

const band = computed(() => {
  const avg = chart.value?.average ?? 0;
  return { high: avg + 1, mid: avg - 3.5, low: avg - 7.5 };
});

function pointColor(amount: number) {
  const { high, mid, low } = band.value;
  if (amount >= high) return sage;
  if (amount <= low) return warmCoral;
  if (amount >= mid) {
    const weight = Math.round(((amount - mid) / (high - mid)) * 100);
    return `color-mix(in srgb, ${sage} ${weight}%, ${warmAmber})`;
  }
  const weight = Math.round(((amount - low) / (mid - low)) * 100);
  return `color-mix(in srgb, ${warmAmber} ${weight}%, ${warmCoral})`;
}
</script>

<template>
  <section
    v-if="chart"
    data-testid="episode-coverage"
    class="coverage-sheet min-w-0 rounded-xl border border-hairline bg-card-background text-ink"
    :class="{
      'mt-3.5': statsPath,
      'pb-3.5': compact && (statsPath || !detail),
      'coverage-summary': statsPath && compact,
      'coverage-detail': compact && !statsPath,
    }"
  >
    <div v-if="compact" class="flex flex-wrap items-center justify-between gap-2">
      <h2 class="text-sm font-semibold tracking-tight text-ink sm:text-[0.9375rem]">{{ shortTitle }}</h2>
      <NuxtLink
        v-if="statsPath"
        :to="statsPath"
        data-testid="media-statistics"
        class="inline-flex items-center gap-1 text-xs font-medium text-ink-muted hover:text-ink hover:underline"
      >
        {{ t('mediaInsights.stats') }} <span aria-hidden="true">→</span>
      </NuxtLink>
    </div>
    <div v-else class="flex flex-wrap items-start justify-between gap-2">
      <div class="min-w-0">
        <h2 class="text-sm font-semibold tracking-tight text-ink sm:text-[0.9375rem]">{{ heading }}</h2>
        <p class="mt-0.5 text-xs text-ink-muted">
          {{ t(mode === 'mine' ? 'coverageChart.subtitlePersonal' : 'coverageChart.subtitleEstimate') }}
        </p>
      </div>
      <div class="ms-auto flex flex-wrap items-center justify-end gap-3">
        <label v-if="chart.hasUnique" class="flex cursor-pointer items-center gap-1.5 text-xs text-ink-muted">
          <input v-model="showUnique" type="checkbox" class="accent-sky-500" />
          <span>{{ t('mediaBrowse.stats.uniqueWords') }}</span>
        </label>
        <UiSelectMenu
          :model-value="chart.key"
          :label="heading"
          :options="options"
          size="sm"
          align="end"
          test-id="coverage-level"
          @update:model-value="selection = $event"
        />
      </div>
    </div>

    <div
      v-if="start == null && blocks.length > 1"
      class="mt-3 flex items-center justify-center gap-2 text-sm tabular-nums"
    >
      <button
        type="button"
        class="range-arrow"
        data-testid="coverage-prev"
        :disabled="page === 0"
        :aria-label="t('coverageChart.previous')"
        @click="anchor = offset - blockSize"
      >
        <svg viewBox="0 0 20 20" class="size-5" aria-hidden="true">
          <path d="m12 5-5 5 5 5" fill="none" stroke="currentColor" stroke-width="1.75" />
        </svg>
      </button>
      <UiSelectMenu
        :model-value="offset"
        :options="blocks"
        :label="t('coverageChart.selectRange')"
        size="sm"
        test-id="coverage-range"
        @update:model-value="anchor = $event"
      />
      <button
        type="button"
        class="range-arrow"
        data-testid="coverage-next"
        :disabled="page === blocks.length - 1"
        :aria-label="t('coverageChart.next')"
        @click="anchor = offset + blockSize"
      >
        <svg viewBox="0 0 20 20" class="size-5" aria-hidden="true">
          <path d="m8 5 5 5-5 5" fill="none" stroke="currentColor" stroke-width="1.75" />
        </svg>
      </button>
    </div>

    <div
      ref="plot"
      class="relative mt-3 flex text-xs tabular-nums text-ink-muted"
      dir="ltr"
      @pointerleave="$event.pointerType === 'mouse' && (active = undefined)"
      @focusout="active = undefined"
    >
      <div class="relative mt-3 h-40 w-10 shrink-0">
        <span
          v-for="tick in chart.ticks"
          :key="tick"
          class="absolute end-2 -translate-y-1/2"
          :style="{ top: chart.y(tick) + '%' }"
          >{{ tick }}%</span
        >
      </div>
      <div class="min-w-0 flex-1 px-2 pt-3 pb-8">
        <div class="relative h-40">
          <div
            v-for="tick in chart.ticks"
            :key="tick"
            class="absolute inset-x-0 border-t border-hairline"
            :style="{ top: chart.y(tick) + '%' }"
          />
          <svg
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            class="absolute inset-0 h-full w-full overflow-visible"
            aria-hidden="true"
          >
            <defs>
              <linearGradient
                :id="`${gradient}-line`"
                gradientUnits="userSpaceOnUse"
                x1="0"
                x2="0"
                :y1="chart.y(band.high)"
                :y2="chart.y(band.low)"
              >
                <stop offset="0" :stop-color="sage" />
                <stop offset="0.53" :stop-color="warmAmber" />
                <stop offset="1" :stop-color="warmCoral" />
              </linearGradient>
              <linearGradient :id="`${gradient}-area`" gradientUnits="userSpaceOnUse" x1="0" x2="100">
                <stop
                  v-for="point in chart.points"
                  :key="point.number"
                  :offset="chart.x(point.index) / 100"
                  :stop-color="pointColor(point.amount)"
                />
              </linearGradient>
              <linearGradient :id="gradient" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="100">
                <stop stop-color="white" stop-opacity=".22" />
                <stop offset="1" stop-color="white" stop-opacity=".01" />
              </linearGradient>
              <mask :id="`${gradient}-fade`" maskUnits="userSpaceOnUse" x="0" y="0" width="100" height="100">
                <rect width="100" height="100" :fill="`url(#${gradient})`" />
              </mask>
            </defs>
            <path :d="chart.area" :fill="`url(#${gradient}-area)`" :mask="`url(#${gradient}-fade)`" />
            <path
              :d="chart.line"
              fill="none"
              :stroke="`url(#${gradient}-line)`"
              stroke-width="2.5"
              stroke-linejoin="round"
              vector-effect="non-scaling-stroke"
            />
            <path
              v-if="chart.drawUnique"
              :d="chart.secondary"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-dasharray="5 4"
              vector-effect="non-scaling-stroke"
              class="text-sky-500"
            />
          </svg>
          <div
            v-if="chart.points.length"
            class="pointer-events-none absolute inset-x-0 z-10 border-t border-dashed border-ink-muted/60"
            :style="{ top: chart.y(chart.average) + '%' }"
          >
            <span
              class="absolute end-0 -top-2.5 rounded border border-hairline bg-card-background px-1.5 py-px text-[10px] font-semibold tabular-nums text-ink-muted"
            >
              {{ pct(chart.average) }}
            </span>
          </div>
          <p v-if="!chart.points.length" class="absolute inset-0 grid place-items-center text-center">
            <span class="rounded bg-card-background px-3 py-1">{{ t('coverageChart.empty') }}</span>
          </p>
          <NuxtLink
            v-for="(p, idx) in chart.points"
            :key="p.number"
            :to="p.prepPath"
            class="absolute inset-y-0 focus-visible:outline focus-visible:outline-emerald-500"
            :style="{
              left: (idx > 0 ? (chart.x(chart.points[idx - 1]!.index) + chart.x(p.index)) / 2 : 0) + '%',
              right:
                (idx + 1 < chart.points.length
                  ? 100 - (chart.x(p.index) + chart.x(chart.points[idx + 1]!.index)) / 2
                  : 0) + '%',
            }"
            :aria-label="`${p.label} · ${pct(p.amount)}`"
            @keydown.esc="active = undefined"
            @pointerenter="$event.pointerType !== 'touch' && inspect(p.number, $event)"
            @pointerdown="touch(p.number, $event)"
            @click.capture="follow"
            @focus="inspect(p.number, $event)"
          />
          <template v-for="p in chart.points" :key="'m-' + p.number">
            <span
              v-if="active === p.number"
              class="pointer-events-none absolute inset-y-0 border-l opacity-45"
              :style="{ left: chart.x(p.index) + '%', borderColor: pointColor(p.amount) }"
            />
            <span
              class="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-card-background"
              :class="active === p.number ? 'size-3.5' : 'size-2'"
              :style="{ left: chart.x(p.index) + '%', top: chart.y(p.amount) + '%', backgroundColor: pointColor(p.amount) }"
            />
            <span
              v-if="chart.drawUnique && p.unique != null"
              class="pointer-events-none absolute z-10 size-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-sky-500"
              :style="{ left: chart.x(p.index) + '%', top: chart.y(p.unique) + '%' }"
            />
            <span
              v-if="chart.count <= 12 || (p.index - offset) % 2 === 0 || p.index - offset === chart.count - 1"
              class="pointer-events-none absolute top-full mt-2 -translate-x-1/2"
              :class="active === p.number ? 'font-semibold text-ink' : ''"
              :style="{ left: chart.x(p.index) + '%' }"
              >{{ p.number }}</span
            >
          </template>
        </div>
      </div>
      <div
        v-if="focused"
        role="tooltip"
        class="pointer-events-none absolute bottom-12 z-20 w-52 max-w-full rounded-lg border border-hairline bg-card-background px-3 py-2.5 text-ink shadow-lg"
        :style="{ left: tooltipLeft }"
      >
        <p class="truncate text-xs font-medium text-ink-muted">
          <span class="font-semibold text-ink">{{ focused.label }}</span
          ><template v-if="!focused.locked && focused.name"> · {{ focused.name }}</template>
        </p>
        <div class="mt-1 flex items-baseline gap-2 tabular-nums">
          <span class="text-base font-bold leading-none text-ink">{{ pct(focused.amount) }}</span>
          <span v-if="focused.unique != null" class="text-xs text-ink-muted">
            {{ pct(focused.unique) }} {{ t('mediaEpisodes.unique').toLocaleLowerCase(locale) }}
          </span>
        </div>
        <p v-if="focused.figures?.words || focused.durationMs" class="mt-1 text-[11px] tabular-nums text-ink-faint">
          <template v-if="focused.figures?.words">
            {{ formatNumber(focused.figures.words) }} {{ t('episodePrep.words').toLocaleLowerCase(locale) }}
          </template>
          <template v-if="focused.figures?.words && focused.durationMs"> · </template>
          <template v-if="focused.durationMs">{{ formatDuration(focused.durationMs) }}</template>
        </p>
      </div>
    </div>

    <div
      v-if="!compact && start == null && blocks.length > 1"
      data-testid="coverage-trend"
      class="relative mb-3 ms-10 mt-1 flex h-11 overflow-hidden rounded-md border border-hairline bg-control-hover"
      dir="ltr"
    >
      <svg
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        class="pointer-events-none absolute inset-x-0 top-1 h-8 w-full"
        aria-hidden="true"
      >
        <path
          :d="chart.trend"
          fill="none"
          :stroke="`url(#${gradient}-line)`"
          stroke-width="1.5"
          stroke-linejoin="round"
          vector-effect="non-scaling-stroke"
        />
      </svg>
      <button
        v-for="block in blocks"
        :key="block.value"
        type="button"
        class="relative h-full min-w-0 focus-visible:outline-offset-[-2px]"
        :class="
          block.value === offset ? 'border-x-2 border-ink-muted bg-ink/5' : 'bg-card-background/50 hover:bg-transparent'
        "
        :style="{ width: block.width }"
        :aria-label="block.label"
        :title="block.label"
        :aria-pressed="block.value === offset"
        @click="anchor = block.value"
      />
    </div>

    <div
      v-if="compact && !statsPath && detail"
      class="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums text-ink-muted"
    >
      <span
        ><strong class="font-semibold text-ink">{{ detail.label }}</strong> · {{ pct(detail.amount) }}</span
      >
      <NuxtLink :to="detail.prepPath" class="font-medium text-ink hover:underline"
        >{{ t('mediaInsights.open') }} →</NuxtLink
      >
    </div>
    <div v-if="!compact" class="mt-2 flex flex-wrap gap-x-6 gap-y-1.5 text-xs tabular-nums text-ink-muted">
      <span>
        {{ t('coverageChart.average') }}
        <strong class="ms-1 font-semibold text-ink">{{ pct(chart.average) }}</strong>
      </span>
      <span v-for="key in ['high', 'low'] as const" :key="key">
        {{ t(`coverageChart.${key}`) }}
        <NuxtLink :to="chart[key].prepPath" class="ms-1 font-semibold text-ink hover:underline"
          >{{ chart[key].label }} · {{ pct(chart[key].amount) }}</NuxtLink
        >
      </span>
    </div>
  </section>
</template>

<style scoped>
.coverage-sheet {
  --sheet-x: 1rem;
  padding: 0.875rem var(--sheet-x);
}
@media (max-width: 767px) {
  .coverage-sheet {
    --sheet-x: 0.875rem;
    padding: 0.75rem var(--sheet-x);
  }
}
.coverage-summary .h-40 {
  height: 6.75rem;
}
.coverage-summary .overflow-x-auto,
.coverage-detail .overflow-x-auto {
  padding-bottom: 1.55rem;
}
.coverage-summary [dir='ltr'],
.coverage-detail [dir='ltr'] {
  margin-top: 0.55rem;
}
@media (max-width: 639px) {
  .coverage-summary .h-40 {
    height: 6rem;
  }
  .coverage-detail .h-40 {
    height: 8rem;
  }
}

.range-arrow {
  display: grid;
  place-items: center;
  width: 2.25rem;
  height: 2.25rem;
  border-radius: 0.375rem;
  color: var(--ink);
}
.range-arrow:disabled {
  opacity: 0.3;
}
.range-arrow:enabled:hover {
  background: var(--control-hover);
}
dd {
  text-align: end;
  font-weight: 600;
}
dt {
  color: var(--ink-muted);
}
</style>
