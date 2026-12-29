<script setup lang="ts">
/** The page of the decks before anything of it is known: each box where it is going to be, so that nothing jumps. */
const { t } = useI18n();
</script>

<template>
  <div class="bones" role="status" :aria-label="t('study.loading')" data-testid="study-skeleton">
    <div class="nd-study-box bones__day" aria-hidden="true">
      <span class="nd-study-bone bones__today" />
      <span class="bones__ring" />
      <span class="bones__says">
        <span v-for="n in 3" :key="n" class="nd-study-bone" />
      </span>
      <span class="nd-study-bone bones__go" />
      <span class="nd-study-bone bones__studied" />
    </div>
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

.bones__day {
  display: flex;
  height: 134px;
  align-items: center;
  gap: 32px;
  padding: 18px 24px;
}

.bones__today,
.bones__studied {
  display: none;
}

.bones__ring {
  width: 96px;
  height: 96px;
  flex-shrink: 0;
  border: 6px solid var(--study-track);
  border-radius: 50%;
}

.bones__says {
  display: grid;
  min-width: 0;
  flex: 1;
  gap: 14px;
}

.bones__says > :first-child {
  width: 45%;
}

.bones__says > :nth-child(2) {
  width: 70%;
}

/* On a phone there is one for each kind of card. */
.bones__says > :last-child {
  display: none;
}

.bones__go {
  width: 200px;
  height: 44px;
  flex-shrink: 0;
  border-radius: 8px;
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

@media (min-width: 641px) and (max-width: 760px) {
  .bones__go {
    width: 150px;
  }
}

@media (max-width: 640px) {
  .bones {
    gap: 16px;
  }

  .bones__day {
    display: grid;
    height: 310px;
    grid-template-columns: auto minmax(0, 1fr);
    align-content: start;
    gap: 20px 28px;
    padding: 20px;
  }

  .bones__today {
    display: block;
    width: 60px;
    height: 16px;
    grid-column: 1 / -1;
  }

  .bones__studied {
    display: block;
    width: 75%;
    grid-column: 1 / -1;
    justify-self: center;
  }

  .bones__ring {
    width: 112px;
    height: 112px;
  }

  .bones__says {
    gap: 20px;
  }

  .bones__says > :nth-child(n) {
    display: block;
    width: 100px;
  }

  .bones__go {
    width: 100%;
    height: 50px;
    grid-column: 1 / -1;
    border-radius: 12px;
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
