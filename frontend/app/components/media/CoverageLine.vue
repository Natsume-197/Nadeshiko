<script setup lang="ts">
import type { CoverageVisit } from './coverageVisits';
import type { TitleInsights } from '~~/server/api/media/insights/[publicId].get';
const props = defineProps<{ data?: TitleInsights; visits?: CoverageVisit[]; mine?: number }>();
const { t, locale } = useI18n();
const { formatNumber } = useFormat();
const index = ref<number>();
const pct = (value: number) => new Intl.NumberFormat(locale.value, { maximumFractionDigits: 1 }).format(value) + '%';
const series = computed(() => {
  if (props.visits) {
    const date = new Intl.DateTimeFormat(locale.value, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      timeZone: 'UTC',
    });
    return props.visits.map((v) => ({ value: Date.parse(v.day), label: date.format(new Date(v.day)), pct: v.pct }));
  }
  return (props.data?.coverage ?? []).map((p) => ({
    value: p.words,
    label: t('mediaInsights.words', { n: formatNumber(p.words) }),
    pct: p.pct,
  }));
});
const points = computed(() => {
  const list = series.value;
  const start = list[0]?.value ?? 0;
  const span = (list.at(-1)?.value ?? 0) - start;
  return list.map((p) => ({ ...p, x: span ? (100 * (p.value - start)) / span : 50 }));
});
const picked = computed(() => points.value[Math.min(index.value ?? points.value.length - 1, points.value.length - 1)]);
const axis = computed(() => {
  if (!props.visits || points.value.length < 2) return { low: 0, high: 100 };
  const values = points.value.map((p) => p.pct);
  const low = Math.max(0, Math.floor((Math.min(...values) - 1) / 2) * 2);
  const high = Math.min(100, Math.ceil((Math.max(...values) + 1) / 2) * 2);
  return { low, high };
});
const y = (v: number) => (100 * (v - axis.value.low)) / (axis.value.high - axis.value.low);
const ticks = computed(() => [0, 1, 2, 3, 4].map((i) => axis.value.low + (i * (axis.value.high - axis.value.low)) / 4));
const path = computed(() => points.value.map((p, i) => (i ? 'L' : 'M') + p.x + ' ' + (100 - y(p.pct))).join(' '));
function pick(e: PointerEvent) {
  const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
  const x = (100 * (e.clientX - rect.left)) / rect.width;
  let best = Infinity;
  points.value.forEach((p, i) => {
    if (Math.abs(p.x - x) < best) {
      best = Math.abs(p.x - x);
      index.value = i;
    }
  });
}
</script>
<template>
  <div class="mt-3 text-sm text-ink-muted" data-testid="coverage-line">
    <div v-if="data?.goals" class="mb-3 flex flex-wrap items-center justify-between gap-2 tabular-nums">
      <div class="flex flex-wrap items-center gap-1.5 text-xs">
        <span
          v-for="n in [90, 95, 98]"
          :key="n"
          class="inline-flex items-baseline gap-1.5 rounded-md bg-surface-lift px-2 py-1"
        >
          <span class="text-ink-muted">{{ n }}%</span>
          <strong class="font-semibold text-ink">
            {{ formatNumber(data.goals.find((g) => g.target === n)?.words ?? 20000)
            }}{{ data.goals.some((g) => g.target === n) ? '' : '+' }}
          </strong>
        </span>
      </div>
      <span v-if="mine != null" class="text-xs text-ink-muted">
        {{ t('coverageChart.mine') }} · <strong class="font-semibold text-ink">{{ pct(mine) }}</strong>
      </span>
    </div>
    <div v-else class="flex flex-wrap justify-between gap-2">
      <h2 class="sr-only">{{ t(visits ? 'mediaInsights.history' : 'mediaInsights.ranked') }}</h2>
      <span v-if="visits" class="text-xs">{{ t('mediaInsights.device') }}</span>
    </div>
    <template v-if="picked">
      <div
        class="relative ms-11 me-3 mt-5 mb-8 h-36 touch-pan-y focus-within:outline text-xs tabular-nums"
        dir="ltr"
        @pointermove="pick"
        @pointerdown="pick"
      >
        <div
          v-for="n in ticks"
          :key="n"
          class="absolute inset-x-0 border-t border-hairline"
          :style="{ bottom: y(n) + '%' }"
        >
          <span class="absolute right-full me-2 -translate-y-1/2">{{ pct(n) }}</span>
        </div>
        <div
          v-if="!visits && mine != null"
          class="absolute inset-x-0 border-t border-dashed border-[#52b788]/70"
          :style="{ bottom: mine + '%' }"
        />
        <svg
          class="absolute inset-0 h-full w-full overflow-visible"
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <path v-if="points.length > 1" :d="path + ' L100 100 H0 Z'" fill="#9b7ede" opacity=".13" />
          <path :d="path" fill="none" stroke="#9b7ede" stroke-width="2.5" vector-effect="non-scaling-stroke" />
        </svg>
        <span
          v-for="p in points"
          :key="p.value"
          class="absolute size-1.5 -translate-x-1/2 translate-y-1/2 rounded-full bg-[#9b7ede]"
          :style="{ left: p.x + '%', bottom: y(p.pct) + '%' }"
        />
        <span
          class="absolute size-3 -translate-x-1/2 translate-y-1/2 rounded-full bg-[#9b7ede] ring-2 ring-card-background"
          :style="{ left: picked.x + '%', bottom: y(picked.pct) + '%' }"
        />
        <div class="absolute inset-x-0 top-full mt-2 flex justify-between">
          <template v-if="visits"
            ><span>{{ points[0]?.label }}</span
            ><span v-if="points.length > 1">{{ points.at(-1)?.label }}</span></template
          >
          <template v-else
            ><span v-for="v in [0, 5, 10, 15, 20]" :key="v">{{ v ? v + 'k' : 0 }}</span></template
          >
        </div>
        <input
          type="range"
          min="0"
          :max="points.length - 1"
          :value="index ?? points.length - 1"
          class="pointer-events-none absolute inset-0 h-full w-full opacity-0"
          :aria-label="t(visits ? 'mediaInsights.history' : 'mediaInsights.ranked')"
          :aria-valuetext="picked.label + ' ' + pct(picked.pct)"
          @input="index = Number(($event.target as HTMLInputElement).value)"
        />
      </div>
      <div class="flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums">
        <strong class="font-semibold text-ink" role="status">{{ picked.label }} · {{ pct(picked.pct) }}</strong>
        <span v-if="visits && visits.length > 1" class="text-xs"
          >{{ points[0]?.label }} · {{ pct(visits[0]!.pct) }} → {{ pct(visits[visits.length - 1]!.pct) }}</span
        >
      </div>
    </template>
    <p v-else class="py-4">{{ t('mediaInsights.empty') }}</p>
  </div>
</template>
