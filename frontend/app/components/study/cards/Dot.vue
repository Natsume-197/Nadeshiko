<script setup lang="ts">
import type { CardStanding } from '~/utils/studyCards';

/** How a card is going, in a colour. Its name is always near, or in what is said of it. */
defineProps<{ standing: CardStanding }>();
</script>

<template>
  <span class="card-dot" :class="`is-${standing}`" aria-hidden="true" />
</template>

<style scoped>
.card-dot {
  display: inline-block;
  width: 8px;
  height: 8px;
  flex-shrink: 0;
  border-radius: 50%;
  background: var(--ink-faint);
}

.is-new {
  background: var(--study-new);
}

.is-learning {
  background: var(--study-learn);
}

.is-young {
  background: var(--study-young);
}

.is-mature {
  background: var(--study-mature);
}

.is-known {
  background: var(--study-known);
}

.is-paused {
  background: var(--study-paused);
}
</style>
