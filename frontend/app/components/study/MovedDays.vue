<script setup lang="ts">
import { axisTop, dayNames } from '~/utils/studyStats';

/**
 * Reviews a day before and after moving the dates: a row of columns each, on the same scale. A finger, the mouse or the
 * keyboard picks a day, and both numbers of it are said.
 */
const props = defineProps<{ today: number; before: number[]; after: number[] }>();

const { t, locale } = useI18n();
const { formatNumber } = useFormat();

const picked = ref(0);
const top = computed(() => axisTop([...props.before, ...props.after]));
const rows = computed(() => [
  { name: t('study.dates.before'), days: props.before },
  { name: t('study.dates.after'), days: props.after },
]);

const names = computed(() => dayNames(locale.value));
function nameOf(i: number, isLong = false) {
  const day = props.today + i;
  if (i === 0) return t('study.today.title');
  return isLong ? names.value.long(day) : names.value.span(day, day, props.today);
}
const ticks = computed(() =>
  props.before.flatMap((_, i) => (i % 10 === 0 ? [{ name: nameOf(i), left: `${place(i)}%` }] : [])),
);
const place = (i: number) => (i * 100) / props.before.length;
const numbers = computed(() =>
  rows.value.map(({ name, days }) => `${name}: ${formatNumber(days[picked.value] ?? 0)}`).join(' · '),
);

function pick(event: PointerEvent) {
  const { left, width } = (event.currentTarget as HTMLElement).getBoundingClientRect();
  const i = Math.floor(((event.clientX - left) / width) * props.before.length);
  picked.value = Math.max(0, Math.min(props.before.length - 1, i));
}
</script>

<template>
  <figure class="moved-days">
    <figcaption>{{ t('study.dates.caption', { days: before.length }) }}</figcaption>
    <div class="moved-days__plot" dir="ltr" @pointerdown="pick" @pointermove="pick">
      <div v-for="row in rows" :key="row.name" class="moved-days__row" aria-hidden="true">
        <p><strong>{{ row.name }}</strong> {{ formatNumber(top) }}</p>
        <div class="moved-days__columns">
          <span v-for="(count, i) in row.days" :key="i" :class="{ 'is-picked': i === picked }">
            <i v-if="count" :style="{ height: `${(count * 100) / top}%` }" />
          </span>
        </div>
      </div>
      <p class="moved-days__ticks" aria-hidden="true">
        <span v-for="tick in ticks" :key="tick.left" :style="{ left: tick.left }">{{ tick.name }}</span>
      </p>
      <input
        v-model.number="picked"
        type="range"
        min="0"
        :max="before.length - 1"
        :aria-label="t('study.dates.caption', { days: before.length })"
        :aria-valuetext="`${nameOf(picked, true)}. ${numbers}`"
      />
    </div>
    <p class="moved-days__day" data-testid="study-dates-day"><strong>{{ nameOf(picked, true) }}</strong> {{ numbers }}</p>
  </figure>
</template>

<style scoped>
.moved-days {
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  color: var(--ink-muted);
}

.moved-days__plot {
  position: relative;
  margin-top: 8px;
  border-radius: 4px;
  cursor: crosshair;
  touch-action: pan-y;
}

.moved-days__plot:has(:focus-visible) {
  outline: 2px solid var(--input-focus-ring);
  outline-offset: 4px;
}

/* The number is the height of the line it stands on. */
.moved-days__row > p {
  display: flex;
  justify-content: space-between;
  font-size: 12px;
  line-height: 20px;
}

.moved-days__row strong,
.moved-days__day strong {
  font-weight: 600;
  color: var(--ink);
}

.moved-days__columns {
  display: flex;
  height: 64px;
  border-block: 1px solid var(--line-subtle);
}

.moved-days__columns > span {
  display: flex;
  min-width: 0;
  flex: 1;
  align-items: flex-end;
  justify-content: center;
}

.moved-days__columns > .is-picked {
  background: color-mix(in srgb, var(--ink) 12%, transparent);
}

.moved-days__columns i {
  width: 72%;
  min-height: 2px;
  border-radius: 3px 3px 0 0;
  background: color-mix(in srgb, var(--ink) 55%, transparent);
}

.moved-days__row + .moved-days__row {
  margin-top: 8px;
}

.moved-days__row + .moved-days__row i {
  background: var(--study-due);
}

.moved-days__ticks {
  position: relative;
  height: 24px;
  font-size: 12px;
  line-height: 24px;
}

.moved-days__ticks > span {
  position: absolute;
  white-space: nowrap;
}

/* It is there for the keyboard: a finger or the mouse picks a day anywhere on the columns. */
.moved-days__plot > input {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  opacity: 0;
  pointer-events: none;
}

.moved-days__day {
  margin-top: 4px;
  font-size: 14px;
}

.moved-days__day > strong {
  margin-inline-end: 6px;
}
</style>
