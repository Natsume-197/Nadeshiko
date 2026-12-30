<script setup lang="ts">
import { mdiAlertOutline } from '@mdi/js';
import type { StudySchedule } from '@brigadasos/nadeshiko-shared/study';
import { type AnkiCardDetail, type CardDetail, formatDays, formatDueIn, formatInterval } from '~/utils/studyCards';
import { recallAt, recallPaths } from '~/utils/recallCurve';

/** How well a card is remembered: since the first answer, today, and what the next date comes from. One that is `fixed`
 * looks as it does in Anki, and has no scene of ours to change. */
const props = defineProps<{
  detail: CardDetail | AnkiCardDetail;
  schedule: StudySchedule;
  fixed?: boolean;
  busy?: boolean;
}>();
const emit = defineEmits<{ scenes: [] }>();

const { t, locale } = useI18n();
const { formatDate, formatNumber, formatPercent } = useFormat();

const share = (ratio: number) => formatPercent(Math.round(ratio * 100) / 100);

const memory = computed(() => (props.detail.recall === null ? null : props.detail.memory));
const chart = computed(() => (memory.value ? recallPaths(memory.value) : null));
const days = computed(() => {
  const year = new Date().getFullYear();
  const names = new Intl.DateTimeFormat(locale.value, { day: 'numeric', month: 'short' });
  return (at: number) => (new Date(at).getFullYear() === year ? names.format(at) : formatDate(at));
});

/** The moment under the pointer. */
const looked = ref<{ at: number; left: number; up: number; recall: number } | null>(null);
function look(event: PointerEvent) {
  if (!memory.value || !chart.value) return;
  const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
  const left = Math.min(1, Math.max(0, (event.clientX - box.left) / box.width));
  const { from, to } = chart.value;
  const at = from + (to - from) * left;
  const recall = recallAt(memory.value.curve, at);
  looked.value = { at, left, up: chart.value.up(recall), recall };
}
watch(
  () => props.detail,
  () => {
    looked.value = null;
  },
);

const hint = computed(() => {
  if (chart.value) return '';
  const { reviews } = props.detail;
  return t(reviews.some(({ rating }) => rating > 0) ? 'study.cards.memory.learning' : 'study.cards.memory.none');
});

const facts = computed(() => {
  const { detail } = props;
  const { intervalDays, stability, difficulty, lapses } = props.schedule;
  const added = { name: t('study.cards.fact.added'), value: detail.addedAt === null ? '—' : formatDate(detail.addedAt) };
  if (detail.reviews.length === 0) {
    const { position } = detail;
    // One that waits for nothing, paused or deleted, has no place in the line.
    return position === null ? [added] : [added, { name: t('study.cards.fact.position'), value: formatNumber(position) }];
  }
  const last = detail.reviews.at(-1)?.interval ?? 0;
  const interval = intervalDays > 0 ? intervalDays : last;
  return [
    { name: t('study.cards.fact.due'), value: detail.dueIn === null ? '—' : formatDueIn(detail.dueIn, locale.value) },
    { name: t('study.cards.fact.interval'), value: interval === 0 ? '—' : formatInterval(interval, locale.value) },
    { name: t('study.cards.fact.lapses'), value: formatNumber(lapses) },
    { name: t('study.cards.fact.stability'), value: stability === null ? '—' : formatDays(stability, locale.value) },
    // As Anki says it: the easiest is 0 % and the hardest, 100 %.
    { name: t('study.cards.fact.difficulty'), value: difficulty === null ? '—' : share((difficulty - 1) / 9) },
    added,
  ];
});
</script>

<template>
  <section class="card-memory nd-study-box">
    <header class="card-panel__head">
      <h3>{{ t('study.cards.memory.title') }}</h3>
      <i18n-t v-if="chart" :keypath="looked ? 'study.cards.memory.on' : 'study.cards.memory.today'" tag="p" scope="global" data-testid="study-card-recall">
        <template #share><b>{{ share(looked?.recall ?? detail.recall ?? 0) }}</b></template>
        <template #day>{{ looked ? days(looked.at) : '' }}</template>
      </i18n-t>
    </header>

    <div v-if="detail.slipping" class="card-memory__slipping" data-testid="study-card-slipping">
      <UiBaseIcon :path="mdiAlertOutline" w="w-[18px]" h="h-[18px]" :size="18" class="card-memory__alert" />
      <span :title="t('study.cards.leechAbout')">{{ t('study.cards.mark.slipping') }}</span>
      <button v-if="!fixed && detail.standing !== 'removed'" type="button" :disabled="busy" data-testid="study-card-change-scene" @click="emit('scenes')">{{ t('study.cards.memory.change') }}</button>
    </div>

    <p v-if="hint" class="card-memory__hint">{{ hint }}</p>
    <div v-else-if="chart" class="card-memory__chart" role="img" :aria-label="t('study.cards.memory.about')" data-testid="study-card-curve">
      <span v-for="line in chart.lines" :key="line.recall" class="card-memory__line" :class="{ 'is-goal': line.goal }" :style="{ '--up': line.up }"><i>{{ share(line.recall) }}</i></span>
      <div class="card-memory__plot" @pointermove="look" @pointerdown="look" @pointerleave="looked = null">
        <svg viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true">
          <path :d="chart.past" vector-effect="non-scaling-stroke" />
          <path :d="chart.ahead" vector-effect="non-scaling-stroke" class="is-ahead" />
        </svg>
        <span v-if="looked" class="card-memory__cross" :style="{ left: `${looked.left * 100}%` }" />
        <span class="card-memory__dot" :style="{ left: `${(looked?.left ?? chart.now) * 100}%`, '--up': looked?.up ?? chart.nowUp }" />
      </div>
      <p class="card-memory__days" aria-hidden="true">
        <!-- With no room between them, today is the one that matters. -->
        <span v-if="chart.now > 0.24">{{ days(chart.from) }}</span>
        <span class="is-now" :style="{ left: `${Math.min(0.94, Math.max(0.06, chart.now)) * 100}%` }">{{ t('study.today.title') }}</span>
      </p>
    </div>

    <dl class="card-memory__facts" data-testid="study-card-facts">
      <div v-for="fact in facts" :key="fact.name">
        <dt>{{ fact.name }}</dt>
        <dd>{{ fact.value }}</dd>
      </div>
    </dl>
  </section>
</template>

<style scoped>
.card-memory__slipping {
  display: flex;
  align-items: center;
  gap: 9px;
  margin: 0 20px 12px;
  font-size: 14px;
}

.card-memory__alert {
  flex-shrink: 0;
  color: var(--study-learn);
}

.card-memory__slipping button {
  margin-inline: auto -8px;
  padding: 4px 8px;
  border-radius: 6px;
  font-weight: 600;
}

.card-memory__slipping button:hover {
  background: var(--surface-lift);
}

.card-memory__hint {
  padding: 0 20px 16px;
  font-size: 14px;
  color: var(--ink-muted);
}

.card-memory__chart {
  --gutter: 42px;
  --height: 110px;
  position: relative;
  margin: 4px 20px 14px;
  padding-inline-start: var(--gutter);
}

.card-memory__plot {
  position: relative;
  height: var(--height);
  touch-action: pan-y;
}

.card-memory__plot svg {
  display: block;
  width: 100%;
  height: 100%;
  overflow: visible;
}

.card-memory__plot path {
  fill: none;
  stroke: var(--study-young);
  stroke-width: 2px;
  stroke-linejoin: round;
}

.card-memory__plot .is-ahead {
  stroke-dasharray: 2 4;
  opacity: 0.6;
}

.card-memory__line {
  position: absolute;
  top: calc(var(--height) * (1 - var(--up)));
  right: 0;
  left: var(--gutter);
  border-top: 1px solid color-mix(in srgb, var(--ink) 7%, transparent);
}

.card-memory__line.is-goal {
  border-top: 1px dashed color-mix(in srgb, var(--ink) 32%, transparent);
}

.card-memory__line i {
  position: absolute;
  right: calc(100% + 8px);
  font-size: 12px;
  font-style: normal;
  font-variant-numeric: tabular-nums;
  line-height: 1;
  color: var(--ink-faint);
  transform: translateY(-50%);
}

.card-memory__cross {
  position: absolute;
  inset-block: 0;
  border-inline-start: 1px solid color-mix(in srgb, var(--ink) 24%, transparent);
}

.card-memory__dot {
  position: absolute;
  top: calc((1 - var(--up)) * 100%);
  width: 11px;
  height: 11px;
  border: 2px solid var(--study-panel);
  border-radius: 50%;
  background: var(--study-young);
  transform: translate(-50%, -50%);
  pointer-events: none;
}

.card-memory__days {
  position: relative;
  height: 18px;
  margin-top: 8px;
  font-size: 12px;
  line-height: 18px;
  white-space: nowrap;
  color: var(--ink-faint);
}

.card-memory__days .is-now {
  position: absolute;
  color: var(--ink);
  transform: translateX(-50%);
}

.card-memory__facts {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 14px 12px;
  padding: 16px 20px 18px;
  border-top: 1px solid var(--study-line);
}

.card-memory__facts dt {
  font-size: 13px;
  color: var(--ink-muted);
}

.card-memory__facts dd {
  font-size: 14px;
  font-weight: 500;
}

@media (max-width: 640px) {
  .card-memory__facts {
    gap: 16px 8px;
    padding: 16px 20px 20px;
  }

  .card-memory__facts dd {
    font-size: 15px;
  }
}
</style>
