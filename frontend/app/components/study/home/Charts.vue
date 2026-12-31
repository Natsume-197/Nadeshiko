<script setup lang="ts">
import { type StudyCalendar, studyStatsApi } from '~/utils/studyStats';

/** The days that went by and the ones to come, side by side, or the one of them that the reader wants. */
const props = defineProps<{
  /** What is done, here or somewhere else, since they were read. */
  revision: string;
  /** All that there is to do today. */
  today: number;
  days: boolean;
  due: boolean;
  /** The numbers of today are on their way. */
  coming: boolean;
}>();
/** What they show, which stays for who comes back to the page. */
const calendar = defineModel<StudyCalendar | null>({ required: true });

const { data, failed, load } = useStatsRequest('study:calendar-failed', (signal) => studyStatsApi.calendar(signal));
watch(data, (read) => {
  if (read) calendar.value = read;
});
onMounted(load);
watch(() => props.revision, load);
// Those are not the ones of now: something was done in another tab, or another day has begun.
watch(calendar, (now) => now === null && load());
</script>

<template>
  <!-- With nothing to draw and no answer to wait for, it leaves no room. -->
  <div v-if="(calendar || !failed) && (days || due)" class="charts" :class="{ 'is-one': !days || !due }">
    <template v-if="calendar && !coming">
      <StudyHomeDays v-if="days" :calendar="calendar" :wide="!due" />
      <StudyHomeDue v-if="due" :calendar="calendar" :today="today" />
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
