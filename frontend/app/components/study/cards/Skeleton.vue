<script setup lang="ts">
/** The list of cards while it is on its way: the names of its columns and a line for each. */
const { t } = useI18n();
</script>

<template>
  <div role="status" :aria-label="t('study.loading')" data-testid="study-cards-skeleton">
    <div v-for="n in 11" :key="n" class="card-bones" :class="{ 'is-head': n === 1 }" aria-hidden="true">
      <span class="nd-study-bone card-bones__word" />
      <span class="nd-study-bone card-bones__meaning" />
      <span class="nd-study-bone card-bones__due" />
    </div>
  </div>
</template>

<style scoped>
.card-bones {
  display: grid;
  height: 49px;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1.5fr) 110px;
  align-items: center;
  gap: 0 20px;
  padding-inline: 48px 20px;
  border-bottom: 1px solid var(--study-line);
}

.card-bones:last-child {
  border-bottom: 0;
}

.card-bones.is-head {
  height: 41px;
  border-color: var(--line);
}

.is-head > .nd-study-bone {
  height: 10px;
}

.card-bones__word {
  width: 90px;
}

.card-bones__meaning {
  width: 55%;
}

.card-bones__due {
  width: 80px;
  justify-self: end;
}

/* What it means goes under the word. */
@media (max-width: 720px) {
  .card-bones {
    height: 78px;
    grid-template-columns: minmax(0, 1fr) auto;
    align-content: center;
    gap: 12px 20px;
    padding-inline: 40px 14px;
  }

  .card-bones__due {
    order: -1;
    grid-area: 1 / 2;
  }

  .is-head > .card-bones__meaning {
    display: none;
  }
}

@media (max-width: 640px) {
  .card-bones {
    padding-inline-end: 16px;
  }

  .card-bones.is-head {
    height: 45px;
  }
}
</style>
