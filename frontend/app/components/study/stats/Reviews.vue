<script setup lang="ts">
import { formatTook } from '~/utils/studyCards';
import { ANSWER_KINDS, type AnswerKind, type ByKind, KINDS, type StudyHistory, type StudyStats } from '~/utils/studyStats';

/** What was answered in the range, or how long it took, by what the cards were. */
const props = defineProps<{ stats: StudyStats; since: StudyHistory['since'] }>();

/** From the bottom of the bars up. */
const KINDS_UP: readonly AnswerKind[] = ['mature', 'young', 'relearning', 'learning'];

const { t, locale } = useI18n();
const { formatNumber } = useFormat();
const { when, say, ends } = useDayTexts(() => props.stats.day);

const shown = ref<'cards' | 'time'>('cards');
const isTime = computed(() => shown.value === 'time');
const sumOf = (kinds: ByKind) => ANSWER_KINDS.reduce((sum, kind) => sum + kinds[kind], 0);
const points = computed(() =>
  props.stats.points.map(({ day, answers, minutes }) => {
    const values = isTime.value ? minutes : answers;
    return { day, values, all: sumOf(values) };
  }),
);
const total = computed(() => points.value.reduce((sum, { all }) => sum + all, 0));

const took = (minutes: number, display?: 'narrow') => formatTook(minutes * 60_000, locale.value, display);
const texts = computed(() => {
  const { span } = props.stats;
  return say(
    points.value.map(({ day, all }) => ({ name: when(day, day + span - 1), value: all })),
    { running: true, ...(isTime.value ? { amount: (minutes: number) => took(minutes) } : {}) },
  );
});
/** The side of the chart is in hours when there are many minutes. */
const unit = computed(() => (isTime.value && points.value.some(({ all }) => all >= 120) ? 60 : 1));
const bars = computed(() =>
  points.value.map(({ values }) => KINDS_UP.map((kind) => [values[kind] / unit.value, KINDS[kind].colour] as const)),
);
const side = (value: number) => took(value * unit.value, 'narrow');

const picked = ref<number | null>(null);
const legend = computed(() => {
  const point = picked.value === null ? null : points.value[picked.value];
  return KINDS_UP.map((kind) => ({
    colour: KINDS[kind].colour,
    name: t(KINDS[kind].name),
    value: point ? (isTime.value ? took(point.values[kind], 'narrow') : formatNumber(point.values[kind])) : '',
  }));
});
const figures = computed(() =>
  isTime.value ? 3 : formatNumber(Math.max(0, ...points.value.flatMap(({ values }) => Object.values(values)))).length,
);

/** The days of the range since the first answer. */
const days = computed(() => {
  const { day, range } = props.stats;
  const all = day - (props.since ?? day) + 1;
  return range === 'all' ? all : Math.min(all, range);
});
const facts = computed(() => {
  const { studied, timed } = props.stats;
  const perDay = (value: number) =>
    t('study.stats.perDay', { count: isTime.value ? took(value) : formatNumber(Math.round(value)) });
  return [
    { name: t('study.stats.total'), value: isTime.value ? took(total.value) : formatNumber(total.value) },
    { name: t('study.stats.reviews.studied'), value: t('study.stats.reviews.of', { count: formatNumber(studied), all: formatNumber(days.value) }) },
    { name: t('study.stats.average'), value: perDay(total.value / days.value) },
    isTime.value
      ? { name: t('study.stats.reviews.each'), value: timed.answers > 0 ? took(timed.minutes / timed.answers) : '–' }
      : { name: t('study.stats.reviews.whenStudied'), value: perDay(total.value / Math.max(1, studied)) },
  ];
});
</script>

<template>
  <StudyStatsCard :title="t('study.stats.reviews.title')" :picked="picked === null ? null : texts[picked]" :empty="stats.studied === 0" data-testid="study-stats-reviews">
    <template #tools>
      <StudySegments
        v-model="shown"
        small
        :label="t('study.stats.reviews.show')"
        :options="[{ value: 'cards', label: t('study.stats.reviews.cards') }, { value: 'time', label: t('study.stats.reviews.time') }]"
        test-id="study-stats-shown"
      />
    </template>
    <StudyBars
      v-model:picked="picked"
      running
      :name="t('study.stats.reviews.title')"
      :bars="bars"
      :texts="texts"
      :format="isTime ? side : undefined"
      :axis="ends(stats.range === 'all' ? -days : -stats.range, points.length)"
      :start="points.length - 1"
    />
    <StudyStatsLegend :items="legend" :figures="figures" />
    <StudyStatsFacts :facts="facts" />
  </StudyStatsCard>
</template>
