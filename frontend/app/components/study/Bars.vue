<script setup lang="ts">
import { axisTop, sideText } from '~/utils/studyStats';

/** A chart of bars, each one in parts of a colour. The one that is pointed at, or reached with the arrows, says what it is
 * where the chart is told: its number goes in `picked`. */
const props = withDefaults(
  defineProps<{
    name: string;
    bars: ReadonlyArray<ReadonlyArray<readonly [value: number, colour: string]>>;
    /** What each one says. */
    texts: readonly string[];
    /** What is written under it: at its ends, and between them. Or under each bar. */
    axis?: readonly string[];
    labels?: readonly string[];
    /** The value at its top, when it is not the one of its highest bar. */
    top?: number;
    format?: (value: number) => string;
    /** With a shade behind of all that there is up to each bar. */
    running?: boolean;
    /** The bar where the arrows begin. */
    start?: number;
    /** The chart above says what is in this one too. */
    silent?: boolean;
  }>(),
  { axis: undefined, labels: undefined, top: undefined, format: undefined, start: 0 },
);
const picked = defineModel<number | null>('picked', { default: null });

const { locale } = useI18n();
const sums = computed(() => props.bars.map((parts) => parts.reduce((sum, [value]) => sum + value, 0)));
const highest = computed(() => props.top ?? axisTop(sums.value));
const scale = computed(() =>
  [highest.value, highest.value / 2].map((value) => props.format?.(value) ?? sideText(value, highest.value, locale.value)),
);

/** The line of the shade, from corner to corner. */
const shade = computed(() => {
  const all = sums.value.reduce((sum, value) => sum + value, 0);
  if (!props.running || all === 0) return '';
  let before = 0;
  const points = sums.value.map((value, i) => {
    before += value;
    return `${((i + 0.5) / sums.value.length) * 100},${100 - (before / all) * 100}`;
  });
  return ['0,100', ...points, '100,0', '100,100'].join(' ');
});

const last = computed(() => props.bars.length - 1);
const { on } = usePickedMark(picked, () => ({ first: 0, last: last.value, now: props.start }), {
  ArrowLeft: -1,
  ArrowRight: 1,
  Home: Number.NEGATIVE_INFINITY,
  End: Number.POSITIVE_INFINITY,
});
const now = computed(() => Math.min(last.value, picked.value ?? props.start));
const slider = computed(() =>
  props.silent
    ? { 'aria-hidden': true }
    : {
        role: 'slider',
        tabindex: 0,
        'aria-label': props.name,
        'aria-valuemin': 0,
        'aria-valuemax': last.value,
        'aria-valuenow': now.value,
        'aria-valuetext': props.texts[now.value],
      },
);
</script>

<template>
  <div class="bars" dir="ltr" v-bind="slider" v-on="on">
    <div class="bars__scale" aria-hidden="true"><span v-for="value in scale" :key="value">{{ value }}</span></div>
    <div class="bars__plot" aria-hidden="true">
      <svg v-if="shade" class="bars__shade" aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="none"><polygon :points="shade" /></svg>
      <span v-for="(parts, i) in bars" :key="i" :data-mark="i" :class="{ 'is-picked': i === picked }">
        <template v-for="([value, colour], part) in parts" :key="part">
          <i v-if="value > 0" :style="{ height: `${(value / highest) * 100}%`, background: colour }" />
        </template>
      </span>
    </div>
    <div v-if="labels" class="bars__labels" aria-hidden="true"><span v-for="label in labels" :key="label">{{ label }}</span></div>
    <div v-else-if="axis" class="bars__axis" aria-hidden="true"><span v-for="label in axis" :key="label">{{ label }}</span></div>
  </div>
</template>

<style scoped>
.bars {
  display: grid;
  grid-template-columns: minmax(27px, auto) minmax(0, 1fr);
  gap: 4px 7px;
  /* The number at the top stands on its line. */
  padding-top: 8px;
  border-radius: 4px;
  touch-action: pan-y;
}

.bars:focus-visible {
  outline: 2px solid var(--input-focus-ring);
  outline-offset: 4px;
}

.bars__scale,
.bars__axis,
.bars__labels {
  font-size: 11px;
  line-height: 16px;
  font-variant-numeric: tabular-nums;
  color: var(--ink-faint);
}

.bars__scale {
  display: grid;
  grid-template-rows: repeat(2, 1fr);
  text-align: end;
  white-space: nowrap;
}

.bars__scale span {
  margin-top: -8px;
}

/* A line at its top and another one at its half. */
.bars__plot {
  position: relative;
  display: flex;
  height: var(--bars-height, 132px);
  border-bottom: 1px solid var(--line);
  background: linear-gradient(var(--study-line) 1px, transparent 1px) 0 0 / 100% 50%;
}

.bars__shade {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  fill: color-mix(in srgb, var(--ink) 4.5%, transparent);
  pointer-events: none;
}

.bars__plot > span {
  position: relative;
  display: flex;
  min-width: 0;
  flex: 1;
  flex-direction: column-reverse;
  gap: 1px;
  padding-inline: var(--bars-gap, 1px);
  overflow: hidden;
}

.bars__plot i {
  min-height: 1px;
  flex: none;
}

.bars__plot i:last-of-type {
  border-radius: 2px 2px 0 0;
}

.bars__plot .is-picked {
  background: var(--surface-lift);
}

.bars__axis,
.bars__labels {
  grid-column: 2;
}

.bars__axis {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  white-space: nowrap;
}

/* There is only a day. */
.bars__axis span:first-child:last-child {
  margin-inline: auto;
}

.bars__labels {
  display: grid;
  grid-auto-columns: minmax(0, 1fr);
  grid-auto-flow: column;
  text-align: center;
}
</style>
