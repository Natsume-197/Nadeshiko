<script setup lang="ts">
/** The statistics before any is known: what chooses how far back, and the first of the charts. */
const { t } = useI18n();
</script>

<template>
  <div role="status" :aria-label="t('study.loading')" data-testid="study-stats-skeleton">
    <span class="nd-study-bone stats-bones__range" />
    <div class="stats-bones" aria-hidden="true">
      <StudyHomeChartSkeleton v-for="n in 5" :key="n" />
    </div>
  </div>
</template>

<style scoped>
.stats-bones__range {
  width: 262px;
  height: 36px;
  margin-bottom: 20px;
  border-radius: 8px;
}

.stats-bones {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 20px;
}

.stats-bones > * {
  height: 284px;
}

/* The days of the year. */
.stats-bones > :nth-child(3) {
  height: 209px;
  grid-column: 1 / -1;
}

.stats-bones > :nth-child(n + 4) {
  height: 334px;
}

@media (max-width: 960px) {
  .stats-bones {
    grid-template-columns: minmax(0, 1fr);
    gap: 16px;
  }
}

@media (max-width: 640px) {
  .stats-bones__range {
    width: 100%;
    height: 44px;
    margin-bottom: 16px;
    border-radius: 12px;
  }

  .stats-bones > :first-child {
    height: 278px;
  }

  .stats-bones > :nth-child(2) {
    height: 328px;
  }

  .stats-bones > :nth-child(3) {
    height: 218px;
  }
}
</style>
