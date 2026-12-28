<script setup lang="ts">
import { KINDS, MEMORY_TIMES, type Rate, type StudyHistory } from '~/utils/studyStats';

/** How many of the words that came back were remembered, in longer and longer times. */
const props = defineProps<{ memory: StudyHistory['memory']; goal: number }>();

type Shown = 'young' | 'mature' | 'all';

const { t } = useI18n();
const { formatNumber, formatPercent } = useFormat();

const shown = ref<Shown>('all');
const options = computed(() =>
  (['young', 'mature', 'all'] as const).map((value) => ({
    value,
    label: t(value === 'all' ? 'study.stats.range.all' : KINDS[value].name),
  })),
);
const rows = computed(() =>
  MEMORY_TIMES.map((time) => {
    const { young, mature } = props.memory[time];
    const all = { asked: young.asked + mature.asked, remembered: young.remembered + mature.remembered };
    return { time, young, mature, all };
  }),
);
const rate = ({ asked, remembered }: Rate) =>
  asked > 0 ? formatPercent(Math.round((remembered / asked) * 100) / 100) : '–';

const heads = computed(() =>
  shown.value === 'all'
    ? [t(KINDS.young.name), t(KINDS.mature.name), t('study.stats.range.all'), t('study.stats.retention.count')]
    : [t('study.stats.retention.pass'), t('study.stats.retention.fail'), t('study.stats.retention.title')],
);
const cellsOf = (row: (typeof rows.value)[number]): string[] => {
  if (shown.value === 'all') return [rate(row.young), rate(row.mature), rate(row.all), formatNumber(row.all.asked)];
  const { asked, remembered } = row[shown.value];
  return [formatNumber(remembered), formatNumber(asked - remembered), rate(row[shown.value])];
};
</script>

<template>
  <StudyStatsCard class="retention" :title="t('study.stats.retention.title')" :empty="rows.every(({ all }) => all.asked === 0)" data-testid="study-stats-retention">
    <template #side>{{ t('study.stats.retention.goal', { goal: formatPercent(goal) }) }}</template>
    <template #tools><StudySegments v-model="shown" small :label="t('study.stats.retention.show')" :options="options" test-id="study-stats-memory" /></template>
    <table class="retention__table">
      <thead>
        <tr>
          <td />
          <th v-for="name in heads" :key="name" scope="col">{{ name }}</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in rows" :key="row.time">
          <th scope="row">{{ t(`study.stats.time.${row.time}`) }}</th>
          <td v-for="(cell, i) in cellsOf(row)" :key="i">{{ cell }}</td>
        </tr>
      </tbody>
    </table>
  </StudyStatsCard>
</template>

<style scoped>
.retention__table {
  width: 100%;
  table-layout: fixed;
  border-collapse: collapse;
  font-size: 14px;
  line-height: 20px;
  font-variant-numeric: tabular-nums;
}

.retention__table th,
.retention__table td {
  padding-block: 5px;
  text-align: end;
}

.retention__table th {
  font-weight: 400;
  color: var(--ink-muted);
}

.retention__table thead th {
  font-size: 13px;
  line-height: 18px;
  vertical-align: bottom;
}

.retention__table tr > :first-child {
  width: 28%;
  text-align: start;
  white-space: nowrap;
}

.retention__table tbody tr > * {
  border-top: 1px solid var(--study-line);
}

/* What to show has a line of its own there. */
@media (max-width: 640px) {
  .retention :deep(.panel__side) {
    order: 0;
    flex-basis: auto;
  }

  .retention :deep(.panel__tools) {
    order: 1;
    flex-basis: 100%;
    margin: 10px 0 0;
  }

  .retention__table thead th {
    font-size: 12px;
  }

  .retention__table tr > :first-child {
    width: 31%;
  }
}

@media (max-width: 374px) {
  .retention__table tr > :first-child {
    width: 22%;
    white-space: normal;
  }
}
</style>
