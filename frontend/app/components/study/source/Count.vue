<script setup lang="ts">
/** How many words come, and how many of them are still to learn. */
defineProps<{
  counted: { total: number; left: number } | null;
  /** What there is on the screen is of a moment ago. */
  counting?: boolean;
}>();

const { t } = useI18n();
const { formatNumber } = useFormat();
</script>

<template>
  <p v-if="counted" class="count" :class="{ 'is-old': counting }" role="status" :aria-busy="counting" data-testid="study-source-count">
    <template v-if="counted.total === 0">{{ t('study.source.noWords') }}</template>
    <template v-else>
      <i18n-t keypath="study.words" :plural="counted.total" tag="span" scope="global">
        <template #count><b>{{ formatNumber(counted.total) }}</b></template>
      </i18n-t>
      <template v-if="counted.left < counted.total">
        ·
        <i18n-t keypath="study.source.toLearn" :plural="counted.left" tag="span" scope="global">
          <template #count><b>{{ formatNumber(counted.left) }}</b></template>
        </i18n-t>
      </template>
    </template>
  </p>
</template>

<style scoped>
.count {
  margin-inline-end: auto;
  font-size: 14px;
  color: var(--ink-muted);
  transition: opacity 150ms ease;
}

.count.is-old {
  opacity: 0.6;
}

.count b {
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: var(--ink);
}
</style>
