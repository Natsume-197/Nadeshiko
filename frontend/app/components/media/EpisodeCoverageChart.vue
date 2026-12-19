<script setup lang="ts">
import { mdiCogOutline } from '@mdi/js';
import { onClickOutside, useLocalStorage, useMediaQuery } from '@vueuse/core';
import type { EpisodeStats } from '~~/server/api/media/episode-stats/[publicId].get';
import { formatDuration } from '~/utils/episodePrep';

interface Episode {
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
  titleCoverage?: number;
}>();
const { t, locale } = useI18n();
const { formatNumber } = useFormat();
const gradient = useId();
const colorModes = ['relative', 'target', 'single'] as const;
type ColorMode = (typeof colorModes)[number];
const settings = ref<HTMLElement>();
const trigger = ref<HTMLButtonElement>();
const open = ref(false);
onClickOutside(settings, () => { open.value = false; });
const storageOptions = { initOnMounted: true, writeDefaults: false };
const colorMode = useLocalStorage<ColorMode>('coverage-chart-color', 'relative', storageOptions);
const target = useLocalStorage('coverage-chart-target', 90, storageOptions);
const green = '#10b981';
const amber = '#f5ad32';
const red = '#f87171';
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
const ordered = computed(() => [...props.episodes].sort((a, b) => a.number - b.number));
const mobile = useMediaQuery('(max-width: 767px)');
const blockSize = computed(() => mobile.value ? 10 : 25);
// Anchor by episode position so changing viewport keeps the same part of the series in view.
const anchor = ref(0);
const blocks = computed(() => {
  const rows = ordered.value;
  const size = blockSize.value;
  return Array.from({ length: Math.ceil(rows.length / size) }, (_, i) => {
    const start = i * size;
    const end = Math.min(start + size, rows.length);
    const first = rows[start]!.number;
    const last = rows[end - 1]!.number;
    const range = first === last ? String(first) : first + '–' + last;
    return {
      value: start,
      label: t('coverageChart.range', { range, total: rows.length }),
      width: (end - start) * 100 / rows.length + '%',
    };
  });
});
const page = computed(() => Math.min(Math.floor(anchor.value / blockSize.value), blocks.value.length - 1));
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
  if (selection.value && keys.includes(selection.value)) return selection.value;
  return keys.includes('mine') ? 'mine' : keys.includes('k5000') ? 'k5000' : keys[0];
});
const numbers = computed(() => new Intl.NumberFormat(locale.value, { maximumFractionDigits: 1 }));
const pct = (n: number) => numbers.value.format(n) + '%';

const fullSeries = computed(() => {
  const key = mode.value;
  if (!key) return null;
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
  // Weight the title estimate by word count, but give every episode equal weight in the mean.
  const weight = points.reduce((sum, p) => sum + (p.figures?.words ?? 0), 0);
  const overall =
    key === 'mine'
      ? props.titleCoverage
      : points.length === rows.length && weight
        ? points.reduce((sum, p) => sum + p.amount * (p.figures?.words ?? 0), 0) / weight
        : undefined;
  const unique = points.flatMap((p) => (p.unique == null ? [] : [p.unique]));
  const hasUnique = unique.length >= 2;
  const drawUnique = showUnique.value && hasUnique;
  const range = [low.amount, high.amount, overall ?? average, ...(drawUnique ? unique : [])];
  const min = Math.min(...range);
  const max = Math.max(...range);
  const step = [2, 5, 10, 15, 20, 25].find((s) => Math.ceil(max / s) - Math.floor(min / s) <= 4) ?? 25;
  const bottom = Math.max(0, Math.min(100 - step * 4, Math.round((min + max) / 2 / step - 2) * step));
  const ticks = Array.from({ length: 5 }, (_, i) => bottom + step * (4 - i));
  const y = (v: number) => 100 - ((v - bottom) * 25) / step;
  // Both plots use the same vertical scale and leave gaps for missing measurements.
  function path(slice: typeof rows, field: 'amount' | 'unique', fill = false) {
    let d = '';
    for (const [i,row] of slice.entries()) {
      const n = row[field];
      if (n == null || row.amount == null) continue;
      const prev = slice[i - 1];
      const next = slice[i + 1];
      const start = prev?.amount == null || prev[field] == null;
      const end = next?.amount == null || next[field] == null;
      const left = (i + 0.5) * 100 / slice.length;
      d += (start ? (fill ? 'M' + left + ' 100L' : 'M') : 'L') + left + ' ' + y(n);
      if (end && fill) d += 'L' + left + ' 100Z';
    }
    return d;
  }
  return { key, rows, average, high, low, overall, hasUnique, drawUnique, ticks, y, path,
    trend: path(rows,'amount') };
});

const chart = computed(() => {
  const series = fullSeries.value;
  if (!series) return null;
  const start = offset.value;
  const rows = series.rows.slice(start, start + blockSize.value);
  const points = rows.filter((row): row is typeof row & { amount: number } => row.amount != null);
  return {
    ...series, points, count: rows.length,
    x: (index: number) => ((index - start + 0.5) * 100) / rows.length,
    line: series.path(rows,'amount'),
    area: series.path(rows,'amount',true),
    secondary: series.drawUnique ? series.path(rows,'unique') : '',
  };
});

// The reference belongs to the whole title, even when displaying a single block.
const reference = computed(() => fullSeries.value?.overall ?? fullSeries.value?.average ?? 0);
const goal = computed(() => Number.isFinite(target.value) ? Math.max(1, Math.min(100, target.value)) : 90);
// Use the displayed precision for both the legend and the line thresholds.
const thresholds = computed(() => {
  const mid = Math.round(reference.value * 10) / 10;
  return colorMode.value === 'target'
    ? { lower: goal.value - 5, upper: goal.value }
    : { lower: mid - 3, upper: mid + 3 };
});
const palette = computed(() => {
  if (colorMode.value === 'single') return [{ value: 100, color: green }, { value: 0, color: green }];
  const { lower, upper } = thresholds.value;
  const fade = colorMode.value === 'target' ? 5 : 0.5;
  return [
    { value: upper, color: green },
    ...(upper - fade > lower ? [{ value: upper - fade, color: amber }] : []),
    { value: lower, color: amber },
    { value: lower - fade, color: red },
  ];
});
// Sample the same linear gradient for HTML markers and the area under the line.
function markerColor(value: number) {
  const stops = palette.value;
  for (const [index, stop] of stops.entries()) {
    if (value < stop.value) continue;
    const prev = stops[index - 1];
    if (!prev || value === stop.value || prev.color === stop.color) return stop.color;
    const weight = 100 * (value - stop.value) / (prev.value - stop.value);
    return 'color-mix(in srgb, ' + prev.color + ' ' + weight + '%, ' + stop.color + ')';
  }
  return stops[stops.length - 1]!.color;
}
const legend = computed(() => {
  if (colorMode.value === 'single') return [];
  const { lower, upper } = thresholds.value;
  const blend = (start: number, end: number) =>
    'linear-gradient(to right, ' + markerColor(start) + ', ' + markerColor(end) + ')';
  const gradual = colorMode.value === 'target';
  const items = [];
  if (lower > 0) {
    items.push({ label: '< ' + pct(lower), swatch: gradual ? blend(Math.max(0, lower - 5), lower) : red });
  }
  const start = Math.max(0, lower);
  items.push({
    label: upper > 100 ? '≥ ' + pct(start) : pct(start) + ' – < ' + pct(upper),
    swatch: gradual ? blend(start, upper) : amber,
  });
  if (upper <= 100) items.push({ label: '≥ ' + pct(upper), swatch: green });
  return items;
});
const topStop = computed(() => palette.value[0]!.value);
const bottomStop = computed(() => palette.value[palette.value.length - 1]!.value);
const stroke = computed(() => colorMode.value === 'single' ? green : 'url(#' + gradient + '-line)');
const plot = ref<HTMLElement>();
const active = ref<number>();
const cursor = ref(0);
const tooltipLeft = computed(() =>
  cursor.value > 250 ? cursor.value - 240 + 'px' : 'min(' + (cursor.value + 16) + 'px, max(0px, 100% - 14rem))',
);
const focused = computed(() => chart.value?.points.find((p) => p.number === active.value));
function inspect(number: number, event: Event) {
  if (!plot.value) return;
  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
  cursor.value = rect.left + rect.width / 2 - plot.value.getBoundingClientRect().left;
  active.value = number;
}
// Preview on the first tap and follow the link on the second.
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
});
</script>

<template>
  <section v-if="chart" data-testid="episode-coverage" class="mt-4 rounded-lg border border-hairline bg-card-background p-4 sm:p-5">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <h2 class="text-base font-semibold text-ink">{{ heading }}</h2>
      <div class="ms-auto flex items-center gap-2">
        <UiSelectMenu :model-value="chart.key" @update:model-value="selection = $event" :label="heading" :options="options" size="sm" align="end" test-id="coverage-level" />
        <div ref="settings" class="relative">
          <button ref="trigger" type="button" data-testid="chart-settings" class="grid size-8 place-items-center rounded-lg border border-hairline text-ink-muted hover:bg-control-hover hover:text-ink"
            :aria-expanded="open" :aria-label="t('coverageChart.colors')" :title="t('coverageChart.colors')" @click="open = !open" @keydown.esc="open = false">
            <UiBaseIcon :path="mdiCogOutline" size="18" />
          </button>
          <fieldset v-if="open" class="absolute end-0 top-full z-20 mt-2 w-60 min-w-0 max-w-[75vw] rounded-lg border border-hairline bg-card-background p-3 text-sm text-ink shadow-lg"
            @keydown.esc="open = false; trigger?.focus()">
            <legend class="sr-only">{{ t('coverageChart.colors') }}</legend>
            <label v-for="key in colorModes" :key="key" class="flex cursor-pointer items-center gap-2 py-1.5">
              <input v-model="colorMode" type="radio" :name="gradient" :value="key" class="accent-emerald-500" />
              {{ t(`coverageChart.${key}`) }}
            </label>
            <label v-if="colorMode === 'target'" class="mt-2 flex items-center gap-2 border-t border-hairline pt-3">
              <input v-model.number="target" type="range" min="1" max="100" step="1" class="min-w-0 flex-1 accent-emerald-500"
                :aria-label="t('coverageChart.target')" :aria-valuetext="pct(goal)" />
              <span class="font-semibold tabular-nums">{{ pct(goal) }}</span>
            </label>
            <p v-else-if="colorMode === 'relative'" class="mt-2 border-t border-hairline pt-2 text-xs text-ink-muted">
              {{ t('coverageChart.margin', { value: pct(reference) }) }}
            </p>
          </fieldset>
        </div>
      </div>
    </div>
    <div class="mt-2 flex flex-wrap items-center justify-between gap-x-5 gap-y-2 text-xs text-ink-muted">
      <div class="flex flex-wrap items-center gap-x-5 gap-y-2">
        <span class="inline-flex items-center gap-2"><i class="h-0.5 w-6" :style="{ background: colorMode === 'single' ? green : 'linear-gradient(to right,' + red + ',' + amber + ',' + green + ')' }" />{{ t('mediaBrowse.stats.allWords') }}</span>
        <label v-if="chart.hasUnique" class="flex cursor-pointer items-center gap-1.5">
          <input v-model="showUnique" type="checkbox" class="accent-sky-500" />
          <i class="w-5 border-t-2 border-dashed border-sky-500" />{{ t('mediaBrowse.stats.uniqueWords') }}
        </label>
        <span v-if="chart.overall != null" class="inline-flex items-center gap-1.5">
          <i class="w-5 border-t border-dashed border-ink-muted" />{{ t('coverageChart.overall') }} <b class="font-semibold text-ink">{{ pct(chart.overall) }}</b>
        </span>
        <span v-if="mode !== 'mine'">{{ t('coverageChart.estimate') }}</span>
      </div>
      <div v-if="legend.length" data-testid="coverage-legend"
        class="flex flex-wrap items-center gap-x-4 gap-y-1.5 tabular-nums">
        <span class="font-medium text-ink">{{ t(`coverageChart.${colorMode}`) }}</span>
        <ul class="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <li v-for="item in legend" :key="item.label" class="inline-flex items-center gap-1.5 whitespace-nowrap">
            <span aria-hidden="true" class="h-1.5 w-4 rounded-full" :style="{ background: item.swatch }" />
            {{ item.label }}
          </li>
        </ul>
      </div>
    </div>
    <div v-if="blocks.length > 1" class="mt-3 flex items-center justify-center gap-2 text-sm tabular-nums">
      <button type="button" class="range-arrow" data-testid="coverage-prev" :disabled="page === 0"
        :aria-label="t('coverageChart.previous')" @click="anchor = offset - blockSize">
        <svg viewBox="0 0 20 20" class="size-5" aria-hidden="true"><path d="m12 5-5 5 5 5" fill="none" stroke="currentColor" stroke-width="1.75" /></svg>
      </button>
      <UiSelectMenu
        :model-value="offset"
        :options="blocks"
        :label="t('coverageChart.selectRange')"
        size="sm"
        test-id="coverage-range"
        @update:model-value="anchor = $event"
      />
      <button type="button" class="range-arrow" data-testid="coverage-next" :disabled="page === blocks.length - 1"
        :aria-label="t('coverageChart.next')" @click="anchor = offset + blockSize">
        <svg viewBox="0 0 20 20" class="size-5" aria-hidden="true"><path d="m8 5 5 5-5 5" fill="none" stroke="currentColor" stroke-width="1.75" /></svg>
      </button>
    </div>
    <div ref="plot" class="relative mt-4 flex text-xs tabular-nums text-ink-muted" dir="ltr" @pointerleave="$event.pointerType === 'mouse' && (active = undefined)" @focusout="active = undefined">
      <div class="relative mt-3 h-40 w-10 shrink-0">
        <span v-for="tick in chart.ticks" :key="tick" class="absolute end-2 -translate-y-1/2" :style="{top: chart.y(tick)+'%'}">{{ tick }}%</span>
      </div>
      <div class="min-w-0 flex-1 overflow-x-auto pt-3 pb-8" @scroll="active = undefined">
        <div class="relative h-40" :style="{ minWidth: chart.count * 24 + 'px' }">
          <div v-for="tick in chart.ticks" :key="tick" class="absolute inset-x-0 border-t border-hairline" :style="{top: chart.y(tick)+'%'}" />
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" class="absolute inset-0 h-full w-full overflow-visible" aria-hidden="true">
            <defs>
              <linearGradient :id="gradient + '-line'" gradientUnits="userSpaceOnUse" x1="0" x2="0"
                :y1="chart.y(topStop)" :y2="chart.y(bottomStop)">
                <stop v-for="stop in palette" :key="stop.value" :offset="(topStop - stop.value) / (topStop - bottomStop)" :stop-color="stop.color" />
              </linearGradient>
              <linearGradient :id="gradient + '-area'" gradientUnits="userSpaceOnUse" x1="0" x2="100">
                <stop v-for="point in chart.points" :key="point.number" :offset="chart.x(point.index) / 100" :stop-color="markerColor(point.amount)" />
              </linearGradient>
              <linearGradient :id="gradient" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="100">
                <stop stop-color="white" stop-opacity=".22" />
                <stop offset="1" stop-color="white" stop-opacity=".015" />
              </linearGradient>
              <mask :id="gradient + '-fade'" maskUnits="userSpaceOnUse" x="0" y="0" width="100" height="100">
                <rect width="100" height="100" :fill="'url(#'+gradient+')'" />
              </mask>
            </defs>
            <path :d="chart.area" :fill="'url(#'+gradient+'-area)'" :mask="'url(#'+gradient+'-fade)'" />
            <path v-if="chart.points.length && chart.overall != null" :d="'M0 '+chart.y(chart.overall)+'h100'" stroke="currentColor" stroke-dasharray="5 5" vector-effect="non-scaling-stroke" />
            <path :d="chart.line" fill="none" :stroke="stroke" stroke-width="2.5" stroke-linejoin="round" vector-effect="non-scaling-stroke" class="text-emerald-500" />
            <path v-if="chart.drawUnique" :d="chart.secondary" fill="none" stroke="currentColor" stroke-width="2" stroke-dasharray="5 4" vector-effect="non-scaling-stroke" class="text-sky-500" />
          </svg>
          <p v-if="!chart.points.length" class="absolute inset-0 grid place-items-center text-center">
            <span class="rounded bg-card-background px-3 py-1">{{ t('coverageChart.empty') }}</span>
          </p>
          <NuxtLink v-for="p in chart.points" :key="p.number" :to="p.prepPath"
            class="absolute inset-y-0 -translate-x-1/2 focus-visible:outline focus-visible:outline-emerald-500"
            :style="{left: chart.x(p.index)+'%', width: 100/chart.count+'%'}"
            :aria-label="p.label+' · '+pct(p.amount)"
            @keydown.esc="active = undefined"
            @pointerenter="$event.pointerType !== 'touch' && inspect(p.number,$event)" @pointerdown="touch(p.number,$event)" @click.capture="follow" @focus="inspect(p.number,$event)">
            <span v-if="active === p.number" class="absolute inset-y-0 left-1/2 border-l opacity-50" :style="{ borderColor: markerColor(p.amount) }" />
            <span class="absolute left-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-card-background" :class="active === p.number ? 'size-3.5' : 'size-2.5'" :style="{top:chart.y(p.amount)+'%', backgroundColor: markerColor(p.amount)}" />
            <span v-if="chart.drawUnique && p.unique != null" class="absolute left-1/2 size-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-sky-500" :style="{top:chart.y(p.unique)+'%'}" />
            <span v-if="chart.count <= 12 || (p.index - offset) % 2 === 0 || p.index - offset === chart.count - 1" class="absolute top-full left-1/2 mt-2 -translate-x-1/2">{{ p.number }}</span>
          </NuxtLink>
        </div>
      </div>
      <div v-if="focused" role="tooltip" class="pointer-events-none absolute bottom-12 z-10 w-56 max-w-full rounded-lg border border-hairline bg-card-background p-3 text-ink shadow-lg" :style="{ left: tooltipLeft }">
        <p class="mb-2 truncate font-semibold">{{ focused.label }}<template v-if="!focused.locked && focused.name"> · {{ focused.name }}</template></p>
        <dl class="grid grid-cols-[1fr_auto] gap-x-2 gap-y-1">
          <dt>{{ t('mediaEpisodes.coverage') }}</dt><dd>{{ pct(focused.amount) }}</dd>
          <template v-if="focused.unique != null"><dt>{{ t('mediaEpisodes.unique') }}</dt><dd>{{ pct(focused.unique) }}</dd></template>
          <template v-if="focused.figures">
            <dt>{{ t('episodePrep.words') }}</dt><dd>{{ formatNumber(focused.figures.words) }}</dd>
            <dt>{{ t('mediaBrowse.stats.uniqueWords') }}</dt><dd>{{ formatNumber(focused.figures.uniqueWords) }}</dd>
          </template>
          <template v-if="focused.durationMs"><dt>{{ t('mediaEpisodes.duration') }}</dt><dd>{{ formatDuration(focused.durationMs) }}</dd></template>
          <template v-if="focused.figures?.charsPerMinute"><dt>{{ t('mediaEpisodes.speed') }}</dt><dd>{{ t('mediaEpisodes.charsPerMinute',{ count:formatNumber(focused.figures.charsPerMinute) }) }}</dd></template>
        </dl>
      </div>
    </div>
    <div v-if="blocks.length > 1" data-testid="coverage-trend"
      class="relative mb-3 ms-10 mt-1 flex h-11 overflow-hidden rounded-md border border-hairline bg-control-hover" dir="ltr">
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" class="pointer-events-none absolute inset-x-0 top-1 h-8 w-full text-emerald-500" aria-hidden="true">
        <path :d="chart.trend" fill="none" :stroke="stroke" stroke-width="1.5" stroke-linejoin="round" vector-effect="non-scaling-stroke" />
      </svg>
      <button v-for="block in blocks" :key="block.value" type="button"
        class="relative h-full min-w-0 focus-visible:outline-offset-[-2px]"
        :class="block.value === offset ? 'border-x-2 border-ink-muted bg-ink/5' : 'bg-card-background/50 hover:bg-transparent'"
        :style="{ width: block.width }" :aria-label="block.label" :title="block.label"
        :aria-pressed="block.value === offset" @click="anchor = block.value" />
    </div>
    <div class="mt-2 flex flex-wrap gap-x-8 gap-y-2 border-t border-hairline pt-3 text-sm tabular-nums text-ink-muted">
      <span>{{ t('coverageChart.average') }} <strong class="ms-1 font-semibold text-ink">{{ pct(chart.average) }}</strong></span>
      <span v-for="key in (['high','low'] as const)" :key="key">{{ t(`coverageChart.${key}`) }}
        <NuxtLink :to="chart[key].prepPath" class="ms-1 font-semibold text-ink hover:underline">{{ chart[key].label }} · {{ pct(chart[key].amount) }}</NuxtLink>
      </span>
    </div>
  </section>
</template>

<style scoped>
.range-arrow {
  display: grid;
  place-items: center;
  width: 2.25rem;
  height: 2.25rem;
  border-radius: 0.375rem;
  color: var(--ink);
}
.range-arrow:disabled { opacity: .3; }
.range-arrow:enabled:hover { background: var(--control-hover); }
dd { text-align: end; font-weight: 600; }
dt { color: var(--ink-muted); }
</style>
