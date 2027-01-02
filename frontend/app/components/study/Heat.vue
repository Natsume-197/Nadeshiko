<script setup lang="ts">
import { dayNames } from '~/utils/studyStats';

/** The days that the reader studied, a column a week, each one as strong as what they did in it. The one that is pointed at,
 * or reached with the arrows, goes in `picked`. Pressed, one with answers is opened: with a finger, once it is the one there
 * is, since the first touch is to read what it says. */
const props = defineProps<{
  name: string;
  /** What the one there is now says. */
  text: string;
  /** The days with answers, and how many. */
  days: ReadonlyArray<readonly [day: number, answers: number]>;
  /** The Monday it begins on. */
  first: number;
  weeks: number;
  today: number;
  /** Of the first and the last week, only the days of this time. */
  from?: number;
  until?: number;
}>();
const picked = defineModel<number | null>('picked', { default: null });
const emit = defineEmits<{ open: [day: number] }>();

const { locale } = useI18n();
const answers = computed(() => new Map(props.days));
/** What a full day is for them. One with many more does not make the others pale. */
const full = computed(() => {
  const usual = props.days.map(([, count]) => count).sort((a, b) => a - b);
  return usual[Math.floor((usual.length - 1) * 0.9)] ?? 1;
});
const levelOf = (count: number) => (count === 0 ? 0 : Math.min(4, Math.ceil((count / full.value) * 4)));
const start = computed(() => Math.max(props.first, props.from ?? props.first));
const end = computed(() => Math.min(props.first + props.weeks * 7 - 1, props.until ?? props.today));
const cells = computed(() =>
  Array.from({ length: props.weeks * 7 }, (_, i) => {
    const day = props.first + i;
    const isOut = day < start.value || (day > end.value && props.until !== undefined);
    return { day, isOut, level: isOut || day > props.today ? null : levelOf(answers.value.get(day) ?? 0) };
  }),
);

/** Each month over the first week that ends in it. The first one needs some weeks for its name, and the last week has no
 * room for one. */
const months = computed(() => {
  const nameOf = (week: number) => dayNames(locale.value).month(props.first + week * 7 + 6);
  const names = Array.from({ length: props.weeks }, (_, week) => ({ week, name: nameOf(week) })).filter(
    ({ week, name }) => week < props.weeks - 1 && (week === 0 || name !== nameOf(week - 1)),
  );
  return (names[1]?.week ?? props.weeks) < 3 ? names.slice(1) : names;
});

const last = computed(() => Math.min(props.today, end.value));
/** From day to day, and from week to week. */
const { on } = usePickedMark(picked, () => ({ first: start.value, last: last.value, now: last.value }), {
  ArrowLeft: -7,
  ArrowRight: 7,
  ArrowUp: -1,
  ArrowDown: 1,
  Home: Number.NEGATIVE_INFINITY,
  End: Number.POSITIVE_INFINITY,
});

let before: number | null = null;
function hold() {
  before = picked.value;
}
const open = (day: number | null) => day !== null && answers.value.get(day) && emit('open', day);
function press(event: MouseEvent) {
  const mark = Number((event.target as HTMLElement).closest<HTMLElement>('[data-mark]')?.dataset.mark ?? Number.NaN);
  if (mark === before) open(mark);
}
</script>

<template>
  <div
    class="heat"
    dir="ltr"
    role="slider"
    tabindex="0"
    :style="{ '--weeks': weeks }"
    :aria-label="name"
    :aria-valuemin="start"
    :aria-valuemax="last"
    :aria-valuenow="picked ?? last"
    :aria-valuetext="text"
    v-on="on"
    @pointerdown.capture="hold"
    @click="press"
    @keydown.enter="open(picked)"
  >
    <div class="heat__cells" aria-hidden="true">
      <i
        v-for="{ day, level, isOut } in cells"
        :key="day"
        :data-mark="level === null ? undefined : day"
        :data-level="level"
        :class="{ 'is-today': day === today && !isOut, 'is-picked': day === picked, 'is-ahead': level === null && !isOut }"
      />
    </div>
    <div class="heat__months" aria-hidden="true">
      <span v-for="{ week, name: month } in months" :key="week" :style="{ gridColumn: week + 1 }">{{ month }}</span>
    </div>
  </div>
</template>

<style scoped>
.heat {
  max-width: calc(var(--weeks) * var(--heat-max, 14px) + (var(--weeks) - 1) * 3px);
  margin-inline: auto;
  border-radius: 4px;
  touch-action: pan-y;
}

.heat:focus-visible {
  outline: 2px solid var(--input-focus-ring);
  outline-offset: 4px;
}

.heat__cells,
.heat__months {
  display: grid;
  grid-template-columns: repeat(var(--weeks), minmax(0, 1fr));
  gap: 3px;
}

.heat__cells {
  grid-template-rows: repeat(7, auto);
  grid-auto-flow: column;
}

.heat__cells i {
  aspect-ratio: 1;
  border-radius: 2px;
}

.heat__cells i:not([data-level='0'], .is-ahead)[data-mark] {
  cursor: pointer;
}

.heat__cells .is-ahead {
  background: color-mix(in srgb, var(--ink) 2.5%, var(--study-panel));
}

.heat__cells [data-level='0'] {
  background: color-mix(in srgb, var(--ink) 6.5%, var(--study-panel));
}

.heat__cells [data-level='1'] {
  background: color-mix(in srgb, var(--accent) 20%, var(--study-panel));
}

.heat__cells [data-level='2'] {
  background: color-mix(in srgb, var(--accent) 40%, var(--study-panel));
}

.heat__cells [data-level='3'] {
  background: color-mix(in srgb, var(--accent) 66%, var(--study-panel));
}

.heat__cells [data-level='4'] {
  background: color-mix(in srgb, var(--accent) 95%, var(--study-panel));
}

.heat__cells .is-today {
  box-shadow: 0 0 0 1px var(--ink-faint);
}

.heat__cells .is-picked {
  box-shadow: 0 0 0 1.5px var(--ink);
}

.heat__months {
  height: 18px;
  margin-top: 6px;
  font-size: 11px;
  color: var(--ink-faint);
}

/* It goes on over the next weeks. */
.heat__months span {
  width: 0;
  white-space: nowrap;
}
</style>
