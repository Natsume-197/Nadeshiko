<script setup lang="ts">
import { mdiCreation } from '@mdi/js';
import { OPERATOR_HUES } from '~/utils/searchPopover';

/** What is part of Plus, marked as everywhere else on the site. */
</script>

<template>
  <span class="plus-mark" :style="{ '--op': OPERATOR_HUES.grammar }"><UiBaseIcon :path="mdiCreation" w="w-3" h="h-3" :size="12" />Plus</span>
</template>

<style scoped>
.plus-mark {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  border-radius: 4px;
  background: color-mix(in srgb, var(--op) 16%, transparent);
  font-size: 11px;
  font-weight: 600;
  line-height: 16px;
  color: color-mix(in srgb, var(--op) 45%, var(--ink));
}
</style>
