<script setup lang="ts">
/** In the place of numbers that could not be read. */
defineEmits<{ retry: [] }>();
const { t } = useI18n();
</script>

<template>
  <div class="stats-retry" role="alert">
    <p>{{ t('study.stats.failed') }}</p>
    <button type="button" class="nd-btn" @click="$emit('retry')">{{ t('study.review.retry') }}</button>
  </div>
</template>

<style scoped>
.stats-retry {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 14px;
  padding: 32px 0;
  text-align: center;
  color: var(--ink-muted);
}

.stats-retry .nd-btn {
  height: 44px;
  padding-inline: 16px;
  color: var(--ink);
}
</style>
