<script setup lang="ts">
/** How far the words of something are: the ones that are known, the ones on their way, and the ones to go. */
const props = defineProps<{ total: number; mature: number; young?: number }>();
const share = (count: number) => `${props.total > 0 ? Math.min(100, (100 * count) / props.total) : 0}%`;
</script>

<template>
  <span class="bar" aria-hidden="true">
    <i v-if="mature > 0" class="bar__mature" :style="{ width: share(mature) }" />
    <i v-if="young" class="bar__young" :style="{ width: share(young) }" />
  </span>
</template>

<style scoped>
.bar {
  display: flex;
  height: 6px;
  gap: 2px;
  overflow: hidden;
  border-radius: 3px;
  background: var(--study-track);
}

.bar i {
  min-width: 2px;
}

.bar__mature {
  background: var(--study-mature);
}

.bar__young {
  background: var(--study-young);
}
</style>
