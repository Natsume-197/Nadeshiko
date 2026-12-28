<script setup lang="ts">
/** A box of the statistics: a chart and what it says, or a few words while there is nothing to draw. */
defineProps<{
  title: string;
  /** What the mark that is pointed at says. */
  picked?: string | null;
  empty?: boolean;
}>();

const { t } = useI18n();
</script>

<template>
  <StudyPanel :title="title" :picked="picked" class="stats-card">
    <template v-if="$slots.side && !empty" #side><slot name="side" /></template>
    <template v-if="$slots.tools && !empty" #tools><slot name="tools" /></template>
    <p v-if="empty" class="stats-card__nothing">{{ t('study.stats.nothing') }}</p>
    <slot v-else />
  </StudyPanel>
</template>

<style scoped>
/* Two side by side are as high as each other, and their charts stand at the same height. */
.stats-card {
  display: flex;
  flex-direction: column;
}

.stats-card > :deep(.panel__body) {
  display: flex;
  flex: 1;
  flex-direction: column;
  justify-content: flex-end;
  padding: 8px 20px 18px;
}

.stats-card__nothing {
  margin: auto;
  padding-block: 40px;
  font-size: 14px;
  color: var(--ink-muted);
}

@media (max-width: 640px) {
  .stats-card > :deep(.panel__body) {
    padding: 12px 20px 20px;
  }
}
</style>
