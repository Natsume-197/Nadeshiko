<script setup lang="ts">
import type { DragSide, SideAnswer } from '~/utils/cardDrag';

/** What letting go of the card would answer. */
defineProps<{ side: DragSide | null; answer?: SideAnswer | null }>();
const { t } = useI18n();
</script>

<template>
  <p v-if="side && answer" class="verdict" :class="[`is-${side}`, `is-${answer.tone}`]" aria-hidden="true">
    {{ t(`study.review.${answer.name}`) }}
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
}

.verdict.is-left {
  right: 16px;
}

.verdict.is-good {
  color: light-dark(#23784a, #5cc48d);
}

.verdict.is-bad {
  color: var(--accent-soft);
}
</style>
