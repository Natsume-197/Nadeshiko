<script setup lang="ts">
/** The place of a card drawn in a frame. */
defineProps<{
  /** False until the first one is there. */
  drawn: boolean;
  /** Where the reader is dragging the card. */
  side: 'left' | 'right' | null;
}>();
</script>

<template>
  <div class="card-stage" :class="{ 'is-waiting': !drawn }">
    <slot />
    <span v-if="!drawn" class="nd-spinner card-stage__wait" aria-hidden="true" />
    <StudyVerdict :side="side" />
  </div>
</template>

<style scoped>
.card-stage {
  position: relative;
  flex: 1;
  min-height: 0;
  overflow: hidden;
  border: 1px solid var(--line);
  border-radius: 14px;
  background: var(--surface);
  box-shadow: var(--shadow-card);
}

.card-stage.is-waiting :deep(iframe) {
  opacity: 0;
}

.card-stage__wait {
  position: absolute;
  inset: 0;
  margin: auto;
}
</style>
