<script setup lang="ts">
/** The start page of who has no deck yet: what a first one can be made of. */
const { t } = useI18n();
const newDeck = useNewDeck();
</script>

<template>
  <section class="first" data-testid="study-first-visit">
    <h2>{{ t('study.new.firstTitle') }}</h2>
    <p>{{ t('study.new.firstAbout') }}</p>
    <StudyNewWays @choose="newDeck = { way: $event }" />
  </section>
</template>

<style scoped>
.first {
  max-width: 560px;
  margin: 24px auto 0;
}

.first h2 {
  font-size: 22px;
  font-weight: 600;
  line-height: 28px;
  text-align: center;
  text-wrap: balance;
}

.first p {
  margin: 4px 0 28px;
  font-size: 15px;
  text-align: center;
  color: var(--ink-muted);
}

@media (max-width: 640px) {
  .first {
    margin-top: 0;
  }

  .first p {
    margin-bottom: 20px;
  }
}
</style>
