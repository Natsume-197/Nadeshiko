<script setup lang="ts">
import { mdiCreation } from '@mdi/js';
import { useMediaQuery } from '@vueuse/core';
import { useTitleInsights } from './titleInsights';
import CoverageLine from './CoverageLine.vue';
import { OPERATOR_HUES } from '~/utils/searchPopover';
import type { TitleInsights } from '~~/server/api/media/insights/[publicId].get';

type Metric = 'ranked' | 'difficulty' | 'distribution' | 'understanding' | 'reuse' | 'potential' | 'pace';
const props = defineProps<{
  source?: ReturnType<typeof useTitleInsights>;
  metric: Metric;
  publicId: string;
  profileKey?: string;
  mine?: number;
  hideLink?: boolean;
  episodes: { number: number; label: string; prepPath: string }[];
}>();
const { t, locale } = useI18n();
const localePath = useLocalePath();
const { formatNumber } = useFormat();
const { data, failed, retry } = props.source ?? useTitleInsights(props);
const selected = ref<number>();
const hovered = ref<number>();
const number = computed(() => new Intl.NumberFormat(locale.value, { maximumFractionDigits: 1 }));
const pct = (n: number) => number.value.format(n) + '%';
watch([() => props.metric, () => props.episodes[0]?.number, data], () => {
  selected.value = undefined;
  hovered.value = undefined;
});
const labels = computed(
  () =>
    ({
      understanding: ['i+0', 'i+1', 'i+2+'],
      reuse: [t('mediaInsights.again'), t('mediaInsights.fresh')],
      pace: [t('mediaInsights.wpm')],
      potential: [t('mediaInsights.unlock'), t('mediaInsights.frequency')],
      difficulty: [t('mediaInsights.average'), t('mediaInsights.peak')],
      distribution: [],
      ranked: [],
    })[props.metric],
);
const colors = computed(
  () =>
    ({
      understanding: ['light-dark(#2e7d63,#52b788)', 'light-dark(#527988,#6ea0b5)', 'light-dark(#7a899d,#7889a0)'],
      reuse: ['light-dark(#7e62c4,#9b7ede)', 'light-dark(#cdc4e6,#4c4466)'],
      pace: ['light-dark(#7a6899,#a18cb3)'],
      potential: ['light-dark(#2e7d63,#52b788)', 'light-dark(#7a6899,#b399d1)'],
      difficulty: ['light-dark(#527988,#6ea0b5)', 'light-dark(#ad6920,#e7ad64)'],
      distribution: ['#52b788', '#7bb6a4', '#6ea0b5', '#e7ad64', '#e58484'],
      ranked: [],
    })[props.metric],
);
const isCurve = computed(() => props.metric === 'potential');
const bandCount = computed(() => data.value?.difficulty?.bands?.reduce((a, b) => a + b, 0) ?? 0);
const rows = computed(() => {
  const stats = new Map(data.value?.episodes?.map((e) => [e.episode, e]));
  return props.episodes.map((ep) => {
    const row = stats.get(ep.number);
    const values = !row
      ? []
      : props.metric === 'difficulty'
        ? row.difficulty == null
          ? []
          : [row.difficulty]
        : props.metric === 'pace'
          ? row.wpm === null
            ? []
            : [row.wpm]
          : props.metric === 'reuse'
            ? [row.repeated, row.fresh]
            : [row.understood, row.one, row.more];
    const total = values.reduce((sum, n) => sum + n, 0);
    const isNormalized = props.metric === 'understanding' || props.metric === 'reuse';
    const parts = isNormalized && total ? values.map((n) => (100 * n) / total) : values;
    const summary =
      props.metric === 'difficulty' && row?.difficulty != null
        ? labels.value[0] + ' ' + row.difficulty + ' · ' + labels.value[1] + ' ' + row.peak
        : props.metric === 'pace' && total
          ? formatNumber(total) + ' ' + labels.value[0]?.toLocaleLowerCase(locale.value)
          : total
            ? parts
                .map((v, i) => labels.value[i] + ' ' + (isNormalized ? pct(v) : formatNumber(v)))
                .join(' · ')
            : '—';
    return { ...ep, parts, raw: values, total, summary, peak: row?.peak };
  });
});
const narrow = useMediaQuery('(max-width: 640px)');
const timeMode = ref(false);
const target = ref(85);
const pace = ref<number | 'custom'>(10);
const custom = ref<number | string>(10);
const daily = computed(() => {
  const value = pace.value === 'custom' ? Number(custom.value) : pace.value;
  return Number.isSafeInteger(value) && value >= 1 ? value : null;
});
const goal = computed(() => {
  const result = data.value;
  if (!result?.sampleSize) return undefined;
  return result.curve.find((p) => p.readable * 100 >= target.value * result.sampleSize);
});
const duration = (days: number) =>
  days
    ? new Intl.NumberFormat(locale.value, { style: 'unit', unit: 'day', unitDisplay: 'long' }).format(days)
    : t('mediaInsights.today');
const goalDays = computed(() => (daily.value && goal.value ? Math.ceil(goal.value.words / daily.value) : null));
watch([timeMode, target, daily, narrow], () => {
  selected.value = undefined;
  hovered.value = undefined;
});
const samples = computed(() => {
  const result = data.value;
  if (!result?.sampleSize) return [];
  const limit = timeMode.value ? goal.value?.words : 200;
  const step = timeMode.value ? daily.value : 1;
  if (!step || limit == null) return [];
  // Keep the last measured checkpoint for a day, including the exact target crossing.
  const byUnit = new Map<number, TitleInsights['curve'][number]>();
  for (const point of result.curve) {
    if (point.words > limit) break;
    byUnit.set(Math.ceil(point.words / step), point);
  }
  const last = Math.max(...byUnit.keys());
  return [...byUnit].map(([unit, p]) => {
    const x = last ? (100 * unit) / last : 0;
    return {
      words: p.words,
      unit,
      x,
      y: (100 * p.readable) / result.sampleSize,
      second: (100 * p.byFrequency) / result.sampleSize,
      label: timeMode.value ? duration(unit) : t('mediaInsights.added', { n: formatNumber(p.words) }),
      summary:
        labels.value[0] +
        ' ' +
        pct((100 * p.readable) / result.sampleSize) +
        ' · ' +
        labels.value[1] +
        ' ' +
        pct((100 * p.byFrequency) / result.sampleSize),
    };
  });
});
// Only thin the hit targets, keeping the same line at every viewport width.
const curve = computed(() => {
  const spacing = 100 / (narrow.value ? 4 : 12);
  let previous = -Infinity;
  return samples.value.filter(({ x }) => {
    if (x !== 100 && (x - previous < spacing || 100 - x < spacing)) return false;
    previous = x;
    return true;
  });
});
const ticks = computed(() => {
  const last = samples.value.at(-1)?.unit ?? 0;
  if (!last) return [{ x: 0, text: '0' }];
  const count = Math.min(4, last);
  return Array.from({ length: count + 1 }, (_, i) => {
    const n = Math.round((i * last) / count);
    const text = timeMode.value ? (n ? formatNumber(n) : t('mediaInsights.today')) : n ? '+' + n : '0';
    return { x: (n * 100) / last, text };
  });
});
const curvePath = computed(() => samples.value.map((p, i) => (i ? 'L' : 'M') + p.x + ' ' + (100 - p.y)).join(' '));
const secondPath = computed(() =>
  samples.value.map((p, i) => (i ? 'L' : 'M') + p.x + ' ' + (100 - p.second)).join(' '),
);
const points = computed(() => (isCurve.value ? curve.value : rows.value));
const hasData = computed(() =>
  isCurve.value
    ? Boolean(data.value?.sampleSize)
    : rows.value.some((r) => r.parts.length && (r.total || props.metric === 'difficulty')),
);
const current = computed(
  () =>
    hovered.value ??
    selected.value ??
    (isCurve.value
      ? curve.value.length - 1
      : rows.value.findIndex((r) => r.total > 0 || (props.metric === 'difficulty' && r.parts.length))),
);
const focus = computed(() => points.value[current.value]);
const max = computed(() => {
  if (isCurve.value || props.metric === 'understanding' || props.metric === 'reuse' || props.metric === 'difficulty') return 100;
  const high = Math.max(1, ...rows.value.map((r) => r.total));
  const step = Math.max(1, 10 ** Math.floor(Math.log10(high / 4)));
  return Math.ceil(high / (4 * step)) * 4 * step;
});
function choose(i: number) {
  selected.value = i;
  hovered.value = undefined;
}
</script>

<template>
  <div class="text-sm text-ink-muted" :data-testid="'insight-' + metric">
    <div v-if="failed" class="flex items-center gap-3">
      {{ t('episodePrep.unavailable') }}
      <button type="button" class="nd-btn nd-btn-sm" @click="retry++">{{ t('episodePrep.retry') }}</button>
    </div>
    <div v-else-if="!data" role="status" class="grid h-44 place-items-center">{{ t('common.loading') }}</div>
    <div v-else-if="metric === 'ranked'">
      <h2 class="text-sm font-semibold tracking-tight text-ink sm:text-[0.9375rem]">{{ t('mediaInsights.rankedTitle') }}</h2>
      <CoverageLine :data="data" :mine="mine" />
    </div>
    <div v-else-if="metric === 'distribution' && bandCount" class="space-y-3.5">
      <h2 class="text-sm font-semibold tracking-tight text-ink sm:text-[0.9375rem]">
        {{ t('mediaInsights.distributionTitle') }}
      </h2>
      <div
        v-for="(count, i) in data.difficulty.bands"
        :key="i"
        class="grid grid-cols-[minmax(4rem,auto)_1fr_3.5rem] items-center gap-2 text-xs tabular-nums sm:grid-cols-[8rem_1fr_4rem]"
      >
        <span class="w-20 sm:w-auto">{{ t('mediaInsights.band' + i) }}</span>
        <div class="h-3.5 overflow-hidden rounded-full bg-control-hover">
          <div class="h-full rounded-full" :style="{ width: (100 * count) / bandCount + '%', background: colors[i] }" />
        </div>
        <span class="text-end font-medium text-ink">{{ pct((100 * count) / bandCount) }}</span>
      </div>
    </div>
    <p v-else-if="!hasData || metric === 'distribution'" class="py-5">{{ t('mediaInsights.empty') }}</p>
    <template v-else>
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h2 class="text-sm font-semibold tracking-tight text-ink sm:text-[0.9375rem]" :class="{ 'pe-24': metric === 'difficulty' }">
          {{
            t(
              metric === 'difficulty' && data.difficulty.lexical
                ? 'mediaInsights.lexical'
                : `mediaInsights.${metric}Title`,
            )
          }}
        </h2>
        <div v-if="isCurve" class="flex flex-wrap items-center gap-2">
          <div class="inline-flex rounded-lg bg-control-hover p-0.5 text-xs font-medium">
            <button
              v-for="mode in ['words', 'time']"
              :key="mode"
              type="button"
              :data-testid="'projection-' + mode"
              :aria-pressed="timeMode === (mode === 'time')"
              class="rounded-md px-2.5 py-1 transition-colors"
              :class="timeMode === (mode === 'time') ? 'bg-card-background font-semibold text-ink shadow-sm' : 'text-ink-muted hover:text-ink'"
              @click="timeMode = mode === 'time'"
            >
              {{ t(mode === 'time' ? 'mediaInsights.time' : 'mediaInsights.wordMode') }}
            </button>
          </div>
          <span class="text-xs text-ink-faint">{{ profileKey ? t('coverageChart.mine') : t('mediaInsights.reference') }}</span>
        </div>
        <div v-else-if="metric === 'understanding'" class="flex flex-wrap items-center gap-2">
          <span class="text-xs">{{ profileKey ? t('coverageChart.mine') : t('mediaInsights.reference') }}</span>
          <NuxtLink
            v-if="!profileKey"
            :to="localePath('/plus')"
            :style="{ '--op': OPERATOR_HUES.grammar }"
            data-testid="insight-understanding-plus"
            class="inline-flex items-center gap-1 rounded bg-[color-mix(in_srgb,var(--op)_16%,transparent)] px-2 py-0.5 text-[11px] font-semibold text-[color-mix(in_srgb,var(--op)_45%,var(--ink))] transition-colors hover:bg-[color-mix(in_srgb,var(--op)_26%,transparent)]"
          >
            <UiBaseIcon :path="mdiCreation" size="11" w="w-3" h="h-3" />
            <span>{{ t('mediaInsights.personalizePlus') }}</span>
          </NuxtLink>
        </div>
      </div>
      <div v-if="isCurve && timeMode" class="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-surface-lift/70 px-3 py-2 text-xs">
        <div class="flex flex-wrap items-center gap-2.5">
          <label class="inline-flex items-center gap-1.5 text-ink-muted"
            >{{ t('mediaInsights.target') }}
            <select
              v-model="target"
              data-testid="projection-target"
              class="rounded-md border border-hairline bg-card-background px-2 py-1 font-semibold text-ink"
            >
              <option v-for="n in [75, 80, 85, 90, 95]" :key="n" :value="n">{{ n }}%</option>
            </select>
          </label>
          <div class="inline-flex items-center gap-1.5 text-ink-muted">
            <select
              :aria-label="t('mediaInsights.daily')"
              v-model="pace"
              data-testid="projection-rate"
              class="max-w-32 rounded-md border border-hairline bg-card-background px-2 py-1 font-semibold text-ink"
            >
              <option v-for="n in [5, 10, 15, 20]" :key="n" :value="n">{{ n }}</option>
              <option value="custom">{{ t('mediaInsights.custom') }}</option>
            </select>
            <input
              v-if="pace === 'custom'"
              v-model.number="custom"
              data-testid="projection-custom"
              type="number"
              min="1"
              step="1"
              inputmode="numeric"
              :aria-label="t('mediaInsights.daily')"
              :aria-invalid="daily === null"
              class="w-16 rounded-md border border-hairline bg-card-background px-2 py-1 text-ink"
            />
            {{ t('mediaInsights.daily') }}
          </div>
        </div>
        <p v-if="!daily" class="text-xs text-ink-muted" role="status">{{ t('mediaInsights.validRate') }}</p>
        <p v-else-if="!goal" class="text-xs text-ink-muted" role="status">{{ t('mediaInsights.unreached') }}</p>
        <p
          v-else
          class="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-xs tabular-nums"
          data-testid="projection-result"
          aria-live="polite"
        >
          <strong class="inline-flex items-center gap-1.5 font-semibold text-ink"
            ><i v-if="goal.words" class="size-2 rounded-full" :style="{ background: colors[0] }" />{{
              goal.words
                ? t('mediaInsights.forecast', { pct: target, days: duration(goalDays ?? 0) })
                : t('mediaInsights.reached', { pct: target })
            }}</strong
          >
          <span v-if="goal.words" class="text-ink-muted">{{ t('mediaInsights.added', { n: formatNumber(goal.words) }) }}</span>
        </p>
      </div>
      <template v-if="!isCurve || !timeMode || (daily && goal?.words)">
        <div class="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
          <span v-for="(label, i) in labels" :key="label" class="inline-flex items-center gap-1.5">
            <i class="size-2 rounded-full" :style="{ background: colors[i] }" />{{ label }}
          </span>
          <span v-if="metric === 'difficulty'">{{ t('mediaInsights.mean') }} · {{ data.difficulty.mean }}/100</span>
          <span v-if="isCurve && timeMode" class="sr-only">{{ t('mediaInsights.daysAxis') }}</span>
          <span v-if="isCurve && data.sampled">{{
            t('mediaInsights.sample', { n: formatNumber(data.sampleSize) })
          }}</span>
        </div>
        <div dir="ltr" class="mt-6 mb-9 flex h-32 sm:h-40 text-xs tabular-nums">
          <div class="relative w-9 shrink-0 sm:w-11">
            <span
              v-for="i in [0, 1, 2, 3, 4]"
              :key="i"
              class="absolute end-2 translate-y-1/2"
              :style="{ bottom: i * 25 + '%' }"
            >
              {{ isCurve || metric === 'understanding' || metric === 'reuse' ? i * 25 + '%' : number.format((max * i) / 4) }}
            </span>
          </div>
          <fieldset
            class="relative min-w-0 flex-1 border-0 p-0"
            :class="{ 'ms-1 me-5': isCurve && !timeMode, 'ms-3 me-5': isCurve && timeMode }"
            @mouseleave="hovered = undefined"
          >
            <div
              v-for="i in [0, 1, 2, 3, 4]"
              :key="i"
              class="absolute inset-x-0 border-t border-hairline"
              :style="{ bottom: i * 25 + '%' }"
            />
            <div
              v-if="metric === 'difficulty' && data.difficulty.mean != null"
              class="pointer-events-none absolute inset-x-0 z-10 border-t border-dashed border-ink-muted"
              :style="{ bottom: data.difficulty.mean + '%' }"
            />
            <template v-if="isCurve">
              <div
                v-if="timeMode"
                class="pointer-events-none absolute inset-x-0 border-t border-dashed border-ink-muted"
                :style="{ bottom: target + '%' }"
              />
              <svg
                v-if="curve.length > 1"
                viewBox="0 0 100 100"
                preserveAspectRatio="none"
                class="absolute inset-0 h-full w-full overflow-visible"
                aria-hidden="true"
              >
                <path :d="curvePath + ' L100 100 H0 Z'" :fill="colors[0]" opacity=".11" />
                <path
                  :d="curvePath"
                  fill="none"
                  :stroke="colors[0]"
                  stroke-width="2.5"
                  vector-effect="non-scaling-stroke"
                />
                <path
                  :d="secondPath"
                  fill="none"
                  :stroke="colors[1]"
                  stroke-dasharray="5 4"
                  stroke-width="2"
                  vector-effect="non-scaling-stroke"
                />
              </svg>
              <button
                v-for="(point, i) in curve"
                :key="point.words"
                type="button"
                class="absolute inset-y-0 flex justify-center rounded focus-visible:outline-offset-2"
                :style="{
                  left: (i ? (point.x + curve[i - 1]!.x) / 2 : 0) + '%',
                  right: (i + 1 < curve.length ? 100 - (point.x + curve[i + 1]!.x) / 2 : 0) + '%',
                }"
                :aria-label="point.label + ' · ' + point.summary"
                :aria-pressed="current === i"
                @mouseenter="hovered = i"
                @focus="choose(i)"
                @click="choose(i)"
              />
              <div
                v-for="(point, i) in curve"
                :key="'marker-' + point.words"
                class="pointer-events-none absolute inset-y-0"
                :style="{ left: point.x + '%' }"
              >
                <span
                  class="absolute size-1.5 -translate-x-1/2 translate-y-1/2 rounded-full"
                  :style="{ background: colors[1], bottom: point.second + '%' }"
                />
                <span
                  class="absolute -translate-x-1/2 translate-y-1/2 rounded-full"
                  :class="current === i ? 'size-3 ring-2 ring-card-background' : 'size-1.5'"
                  :style="{ background: colors[0], bottom: point.y + '%' }"
                />
              </div>
              <span
                v-for="tick in ticks"
                :key="tick.x"
                class="pointer-events-none absolute top-full mt-2 -translate-x-1/2 whitespace-nowrap"
                :style="{ left: tick.x + '%' }"
                >{{ tick.text }}</span
              >
            </template>
            <div v-else class="absolute inset-0 flex">
              <button
                v-for="(row, i) in rows"
                :key="row.number"
                type="button"
                :aria-label="row.label + ' · ' + row.summary"
                :aria-pressed="i === current"
                class="relative flex min-w-0 flex-1 flex-col items-center justify-end rounded-sm px-px hover:bg-surface-hover"
                :class="{ 'bg-surface-hover': i === current }"
                @mouseenter="hovered = i"
                @focus="choose(i)"
                @click="choose(i)"
              >
                <span
                  class="flex h-full w-4/5 max-w-12 flex-col-reverse overflow-hidden"
                  :class="i === current ? 'opacity-100' : 'opacity-85'"
                >
                  <span
                    v-for="(part, j) in row.parts"
                    :key="j"
                    :style="{ height: (part / max) * 100 + '%', background: colors[j] }"
                  />
                </span>
                <span
                  v-if="metric === 'difficulty' && row.peak != null"
                  class="absolute h-0.5 w-4/5 max-w-12"
                  :style="{ bottom: row.peak + '%', background: colors[1] }"
                />
                <span
                  v-if="rows.length <= 12 || i % 2 === 0"
                  class="absolute top-full mt-2"
                  :class="{ 'text-ink font-semibold': i === current }"
                  >{{ row.number }}</span
                >
              </button>
            </div>
          </fieldset>
        </div>
        <div class="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs tabular-nums">
          <span role="status" class="flex flex-wrap items-center gap-x-3 gap-y-1">
            <strong class="font-semibold text-ink">{{ focus?.label }}</strong>
            <template v-if="(metric === 'understanding' || metric === 'reuse') && rows[current]?.total">
              <span v-for="(value, i) in rows[current]?.parts" :key="i" class="inline-flex items-center gap-1 text-xs">
                <i class="size-2 rounded-full" :style="{ background: colors[i] }" />
                <span class="sr-only">{{ labels[i] }}</span
                >{{ pct(value) }}<template v-if="metric === 'reuse' && rows[current]?.raw[i] != null"> ({{ formatNumber(rows[current]!.raw[i]!) }})</template>
              </span>
            </template>
            <template v-else-if="isCurve && curve[current]">
              <span
                v-for="(v, i) in [curve[current]!.y, curve[current]!.second]"
                :key="i"
                class="inline-flex items-center gap-1 text-xs"
                ><i class="size-2 rounded-full" :style="{ background: colors[i] }" /><span class="sr-only">{{
                  labels[i]
                }}</span
                >{{ pct(v) }}</span
              >
            </template>
            <span v-else>{{ focus?.summary }}</span>
          </span>
          <NuxtLink v-if="!hideLink && !isCurve && current >= 0" :to="episodes[current]!.prepPath" class="font-medium text-ink-muted hover:text-ink hover:underline"
            >{{ t('mediaInsights.open') }} →</NuxtLink
          >
        </div>
      </template>
    </template>
  </div>
</template>
