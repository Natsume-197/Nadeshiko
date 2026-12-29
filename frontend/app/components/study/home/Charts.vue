<script setup lang="ts">
import { studyStatsApi } from '~/utils/studyStats';

/** The days that went by and the ones to come, side by side, or the one of them that the reader wants. */
const props = defineProps<{
  /** What is done, here or somewhere else, since they were read. */
  revision: string;
  /** All that there is to do today. */
  today: number;
  days: boolean;
  due: boolean;
}>();

const { data, failed, load } = useStatsRequest('study:calendar-failed', (signal) => studyStatsApi.calendar(signal));
onMounted(load);
watch(() => props.revision, load);
</script>

<template>
  <!-- With nothing to draw and no answer to wait for, it leaves no room. -->
  <div v-if="(data || !failed) && (days || due)" class="charts" :class="{ 'is-one': !days || !due }">
    <template v-if="data">
      <StudyHomeDays v-if="days" :calendar="data" :wide="!due" />
      <StudyHomeDue v-if="due" :calendar="data" :today="today" />
    </template>
    <template v-else>
      <StudyHomeChartSkeleton v-if="days" />
      <StudyHomeChartSkeleton v-if="due" />
    </template>
  </div>
</template>

<style scoped>
.charts {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 20px;
}

.charts.is-one {
  grid-template-columns: minmax(0, 1fr);
}

@media (max-width: 760px) {
  .charts {
    grid-template-columns: minmax(0, 1fr);
    gap: 16px;
  }
}

/* What is to come goes first on a phone. */
@media (max-width: 640px) {
  .charts > :last-child {
    order: -1;
  }
}
</style>
