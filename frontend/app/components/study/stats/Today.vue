<script setup lang="ts">
import { formatTook } from '~/utils/studyCards';
import { KINDS, type StudyHistory } from '~/utils/studyStats';

/** What the reader has done today. */
const props = defineProps<{ today: StudyHistory['today'] }>();

const { t, locale } = useI18n();
const { formatNumber, formatPercent } = useFormat();

const figures = computed(() => {
  const { answers, seconds, again, kinds, right } = props.today;
  return [
    { value: formatNumber(answers), name: t('study.stats.today.cards', answers) },
    { value: seconds > 0 ? formatTook((seconds * 1000) / answers, locale.value) : '–', name: t('study.stats.today.each') },
    { value: formatNumber(again), name: t('study.stats.today.failed', again) },
    {
      value: kinds.mature > 0 ? formatPercent(Math.round((right / kinds.mature) * 100) / 100) : '–',
      name: t('study.stats.today.right'),
    },
  ];
});
const kinds = computed(() => {
  const { learning, relearning, young, mature } = props.today.kinds;
  return [
    { ...KINDS.learning, value: learning },
    { colour: KINDS.young.colour, name: 'study.stats.reviews.title', value: young + mature },
    { ...KINDS.relearning, value: relearning },
  ].map(({ colour, name, value }) => ({ colour, name: t(name), value: formatNumber(value) }));
});
</script>

<template>
  <StudyStatsCard :title="t('study.today.title')" :empty="today.answers === 0" data-testid="study-stats-today">
    <template v-if="today.seconds > 0" #side>{{ formatTook(today.seconds * 1000, locale) }}</template>
    <ul class="figures">
      <li v-for="{ name, value } in figures" :key="name"><b>{{ value }}</b> {{ name }}</li>
    </ul>
    <StudyStatsLegend :items="kinds" />
  </StudyStatsCard>
</template>

<style scoped>
.figures {
  display: grid;
  flex: 1;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  align-content: center;
  gap: 16px;
  padding-block: 6px 14px;
}

.figures li {
  font-size: 14px;
  line-height: 20px;
  color: var(--ink-muted);
}

.figures b {
  display: block;
  font-size: 24px;
  font-weight: 600;
  line-height: 30px;
  font-variant-numeric: tabular-nums;
  color: var(--ink);
}
</style>
