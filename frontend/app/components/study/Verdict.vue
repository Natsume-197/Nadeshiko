<script setup lang="ts">
/** What letting go of the card would answer. */
defineProps<{ side: 'left' | 'right' | null }>();
const { t } = useI18n();
</script>

<template>
  <p v-if="side" class="verdict" :class="`is-${side}`" aria-hidden="true">
    {{ side === 'right' ? t('study.review.knew') : t('study.review.failed') }}
  </p>
</template>

<style scoped>
.verdict {
  position: absolute;
  top: 16px;
  padding: 6px 14px;
  border: 2px solid currentColor;
  border-radius: 10px;
  background: var(--surface);
  font-size: 16px;
  font-weight: 800;
}

.verdict.is-right {
  left: 16px;
  color: light-dark(#23784a, #5cc48d);
}

.verdict.is-left {
  right: 16px;
  color: var(--accent-soft);
}
</style>
