<script setup lang="ts">
/** The page of the decks before anything of it is known: each box where it is going to be, so that nothing jumps. */
const { t } = useI18n();
</script>

<template>
  <div class="bones" role="status" :aria-label="t('study.loading')" data-testid="study-skeleton">
    <StudyHomeDaySkeleton />
    <div class="bones__charts" aria-hidden="true">
      <StudyHomeChartSkeleton v-for="n in 2" :key="n" />
    </div>
    <div class="nd-study-box bones__decks" aria-hidden="true">
      <div class="bones__head">
        <span class="nd-study-bone bones__title" />
        <span class="nd-study-bone bones__new" />
      </div>
      <div v-for="n in 3" :key="n" class="bones__row">
        <span class="nd-study-bone bones__name" />
        <span class="nd-study-bone bones__count" />
      </div>
    </div>
  </div>
</template>

<style scoped>
.bones {
  display: grid;
  gap: 20px;
}

.bones__charts {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 20px;
}

.bones__decks {
  height: 240px;
  overflow: hidden;
}

.bones__head,
.bones__row {
  display: flex;
  height: 60px;
  align-items: center;
  justify-content: space-between;
  gap: 20px;
  padding-inline: 20px;
}

.bones__row {
  border-top: 1px solid var(--study-line);
}

.bones__title {
  width: 110px;
  height: 18px;
}

.bones__new {
  width: 136px;
  height: 36px;
  border-radius: 8px;
}

.bones__name {
  width: 38%;
}

.bones__count {
  width: 20%;
}

@media (max-width: 760px) {
  .bones__charts {
    grid-template-columns: minmax(0, 1fr);
    gap: 16px;
  }
}

@media (max-width: 640px) {
  .bones {
    gap: 16px;
  }

  .bones__decks {
    height: 236px;
    order: 1;
  }

  .bones__charts {
    order: 2;
  }

  .bones__row {
    border-top: 0;
  }
}
</style>
