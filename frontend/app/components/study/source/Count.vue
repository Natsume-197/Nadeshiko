<script setup lang="ts">
import type { SourceCountState } from '~/composables/useSourceCount';

/** How many words come, and how many of them are still to learn. */
defineProps<{ state: SourceCountState }>();
const emit = defineEmits<{ retry: [] }>();

const { t } = useI18n();
const { formatNumber } = useFormat();
</script>

<template>
  <p v-if="state.failed" class="count" role="status" data-testid="study-source-count-failed">
    {{ t('study.source.countFailed') }}
    <button type="button" class="count__retry" data-testid="study-source-count-retry" @click="emit('retry')">{{ t('study.review.retry') }}</button>
  </p>
  <p v-else-if="state.waiting" class="count" role="status" aria-busy="true" data-testid="study-source-count-waiting">
    <span class="nd-spinner" aria-hidden="true" />{{ t('study.source.preparing') }}
  </p>
  <p v-else-if="state.counted" class="count" :class="{ 'is-old': state.counting }" role="status" :aria-busy="state.counting" data-testid="study-source-count">
    <template v-if="state.counted.total === 0">{{ t('study.source.noWords') }}</template>
    <template v-else>
      <i18n-t keypath="study.words" :plural="state.counted.total" tag="span" scope="global">
        <template #count><b>{{ formatNumber(state.counted.total) }}</b></template>
      </i18n-t>
      <template v-if="state.counted.left < state.counted.total">
        ·
        <i18n-t keypath="study.source.toLearn" :plural="state.counted.left" tag="span" scope="global">
          <template #count><b>{{ formatNumber(state.counted.left) }}</b></template>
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

.count__retry {
  margin-inline-start: 4px;
  font-weight: 600;
  color: var(--ink);
  text-decoration: underline;
  text-underline-offset: 3px;
}

.count b {
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: var(--ink);
}
</style>
