<script setup lang="ts">
import { type CardStats, cardsIn, dayBars, pointsFor, type StatsRange } from '~/utils/studyStats';
import { toneAlong } from '~/utils/studyTones';

/** The cards that were added on each day. */
const props = defineProps<{ cards: CardStats; range: StatsRange }>();

const { t } = useI18n();
const { formatNumber } = useFormat();
const { when, say, ends } = useDayTexts(() => props.cards.day);

const days = computed(() => (props.range === 'all' ? (props.cards.added.at(-1)?.[0] ?? 0) + 1 : props.range));
const cut = computed(() => pointsFor(days.value));
const first = computed(() => 1 - cut.value.span * cut.value.points);
const bars = computed(() =>
  dayBars(
    props.cards.added.map(([ago, count]) => [-ago, count]),
    first.value,
    cut.value,
  ),
);
const total = computed(() => bars.value.reduce((sum, { cards }) => sum + cards, 0));
const texts = computed(() => {
  const { day } = props.cards;
  return say(
    bars.value.map(({ from, to, cards }) => ({ name: when(day + from, day + to), value: cards })),
    { running: true },
  );
});
const facts = computed(() => [
  { name: t('study.stats.total'), value: t('study.cards.count', { count: formatNumber(total.value) }, total.value) },
  { name: t('study.stats.average'), value: t('study.stats.perDay', { count: formatNumber(Math.round(total.value / days.value)) }) },
]);
const picked = ref<number | null>(null);
</script>

<template>
  <StudyStatsCard :title="t('study.stats.added')" :picked="picked === null ? null : texts[picked]" :empty="cardsIn(cards.added) === 0" data-testid="study-stats-added">
    <StudyBars
      v-model:picked="picked"
      running
      :name="t('study.stats.added')"
      :bars="bars.map(({ cards: count }, i) => [[count, toneAlong('blue', [0.3, 0.7], i, bars.length)]])"
      :texts="texts"
      :axis="ends(-days, bars.length)"
      :start="bars.length - 1"
    />
    <StudyStatsFacts :facts="facts" />
  </StudyStatsCard>
</template>
