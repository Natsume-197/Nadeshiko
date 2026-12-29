<script setup lang="ts">
import { cardsIn, dayBars, daysText, lengthText, pointsFor, reaches, type Spread, spanText } from '~/utils/studyStats';
import { toneAlong } from '~/utils/studyTones';

/** How many cards there are at each number of days, up to where the reader wants to see. */
const props = defineProps<{ title: string; spread: Spread }>();

const { t, locale } = useI18n();
const { formatPercent } = useFormat();
const { say } = useDayTexts(() => 0);

const zoom = ref<'month' | 0.5 | 0.95 | 1>(0.95);
const zooms = computed(() => [
  { value: 'month' as const, label: lengthText(1, 'month', locale.value) },
  { value: 0.5 as const, label: formatPercent(0.5) },
  { value: 0.95 as const, label: formatPercent(0.95) },
  { value: 1 as const, label: t('study.stats.range.all') },
]);
const cut = computed(() => pointsFor(zoom.value === 'month' ? 30 : reaches(props.spread, zoom.value)));
const bars = computed(() => dayBars(props.spread, 1, cut.value));
const texts = computed(() =>
  say(
    bars.value.map(({ from, to, cards }) => ({ name: spanText(from, to, locale.value), value: cards })),
    { running: true },
  ),
);
const axis = computed(() => {
  const days = cut.value.span * cut.value.points;
  const middle = Math.round(days / 2);
  return [1, ...(middle > 1 && days > 3 ? [middle] : []), ...(days > 1 ? [days] : [])].map((one) => daysText(one, locale.value));
});
const picked = ref<number | null>(null);
</script>

<template>
  <StudyStatsCard :title="title" :picked="picked === null ? null : texts[picked]" :empty="cardsIn(spread) === 0">
    <template #side>{{ t('study.stats.median', { value: daysText(reaches(spread, 0.5), locale) }) }}</template>
    <template #tools><StudySelect v-model="zoom" small :name="t('study.stats.zoom')" :options="zooms" /></template>
    <StudyBars
      v-model:picked="picked"
      running
      :name="title"
      :bars="bars.map(({ cards }, i) => [[cards, toneAlong('blue', [0.3, 0.7], i, bars.length)]])"
      :texts="texts"
      :axis="axis"
    />
  </StudyStatsCard>
</template>
