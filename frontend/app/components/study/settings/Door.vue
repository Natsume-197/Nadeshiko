<script setup lang="ts">
import { mdiChevronRight } from '@mdi/js';

/** A line that opens a window with more settings, and what there is in it now. */
defineProps<{ name: string; value?: string }>();
</script>

<template>
  <button type="button" class="door" aria-haspopup="dialog">
    <span class="door__name">{{ name }}</span>
    <span v-if="value" class="door__value">{{ value }}</span>
    <UiBaseIcon :path="mdiChevronRight" w="w-5" h="h-5" :size="20" class="door__more" />
  </button>
</template>

<style scoped>
.door {
  display: flex;
  width: 100%;
  min-height: 60px;
  align-items: center;
  gap: 12px;
  padding: 10px 14px 10px 20px;
  border-top: 1px solid var(--study-line);
  font-size: 15px;
  line-height: 1.45;
  text-align: start;
  color: var(--ink);
}

.door:hover {
  background: var(--surface-hover);
}

.door:focus-visible {
  outline: 2px solid var(--input-focus-ring);
  outline-offset: -2px;
}

.door__name {
  min-width: 0;
  flex: 1;
  font-weight: 600;
}

.door__value {
  min-width: 0;
  max-width: 60%;
  overflow: hidden;
  font-size: 14px;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--ink-muted);
}

.door__more {
  flex-shrink: 0;
  color: var(--ink-faint);
}

@media (max-width: 640px) {
  .door {
    min-height: 58px;
    padding-inline: 16px;
    border-top: 0;
    font-size: 15.5px;
  }

  .door__name {
    font-weight: 500;
  }

  /* There is less room beside the name, and more under it. */
  .door__value {
    max-width: 50%;
    font-size: 15px;
    line-height: 1.3;
    text-align: end;
    white-space: normal;
  }
}
</style>
