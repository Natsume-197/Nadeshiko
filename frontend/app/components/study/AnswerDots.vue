<script setup lang="ts">
import type { StudyRating } from '@brigadasos/nadeshiko-shared/study';

/** Three dots over the card, as in Anki, with the colour of what was answered to the one before. They go by themselves. */
defineProps<{ rating: StudyRating }>();
</script>

<template>
  <span class="dots" :class="`is-${rating}`" aria-hidden="true" data-testid="study-answer-dots"><i /><i /><i /></span>
</template>

<style scoped>
.dots {
  position: absolute;
  /* Halfway between the line of the progress and the card. */
  bottom: var(--dots-bottom, 10px);
  left: 50%;
  z-index: 5;
  display: flex;
  gap: 4px;
  color: light-dark(#2f9e63, #4cc38a);
  pointer-events: none;
  transform: translateX(-50%);
  animation: answer-dots 2s ease-in forwards;
}

.dots i {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: currentColor;
}

.dots.is-1 {
  color: var(--accent);
}

.dots.is-2 {
  color: light-dark(#b7791f, #e0a84f);
}

.dots.is-4 {
  color: var(--study-new);
}

@keyframes answer-dots {
  0%,
  80% {
    opacity: 1;
  }

  100% {
    opacity: 0;
  }
}
</style>
