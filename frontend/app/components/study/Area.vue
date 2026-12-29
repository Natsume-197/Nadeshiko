<script setup lang="ts">
/** The frame of the pages of the study area: its tabs, and the same width for all. */
defineProps<{
  /** What this page is, for the ones that are not the start page. */
  page?: string;
  /** Its name shows over it, for the ones that are not in the bar. */
  titled?: boolean;
  /** Before the reader studies anything there is nowhere else to go. */
  alone?: boolean;
}>();

const { t } = useI18n();
</script>

<template>
  <div class="nd-page-studio study-area" :class="{ 'is-alone': alone }">
    <template v-if="!alone">
      <StudyNav />
      <StudyFilesComing />
    </template>
    <h1 :class="titled ? 'study-area__title' : 'sr-only'">{{ page ?? t('study.title') }}</h1>
    <slot />
  </div>
</template>

<style scoped>
.study-area {
  /* From the tabs to the page. */
  --study-gap: 20px;
  --progress-color: var(--study-due);
  padding: 8px 16px 24px;
  color: var(--ink);
}

.study-area.is-alone {
  padding-top: var(--study-gap);
}

.study-area > :deep(.study-nav) {
  margin-bottom: var(--study-gap);
}

/* The tabs leave room of their own. */
.study-area > h1 + :deep(.study-section) {
  margin-top: 0;
}

.study-area__title {
  font-size: 22px;
  font-weight: 700;
  letter-spacing: -0.01em;
}

.is-alone .study-area__title {
  padding-bottom: 20px;
  font-size: 28px;
  letter-spacing: -0.02em;
}

@media (min-width: 768px) {
  .study-area {
    max-width: min(var(--page-width), 900px);
    padding-inline: 0;
  }

}

/* The tabs are right under the bar of the site there. */
@media (max-width: 640px) {
  .study-area:not(.is-alone) {
    padding-top: 0;
    margin-top: -8px;
  }
}
</style>
