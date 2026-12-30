<script setup lang="ts">
import { mdiCheck } from '@mdi/js';

/** A theme to choose, drawn as in the settings of the book reader: its letters on its page, with a line of its accent, over
 * its name. `split` draws a second one in the other half, for "Match my device". */
export interface ThemePreviewPalette {
  background: string;
  ink: string;
  accent: string;
}

defineProps<{
  palette: ThemePreviewPalette;
  split?: ThemePreviewPalette;
  label: string;
  selected?: boolean;
}>();

defineEmits<{ select: [] }>();
</script>

<template>
  <button type="button" class="theme-tile" :aria-pressed="selected" @click="$emit('select')">
    <span class="theme-tile__page" aria-hidden="true">
      <span
        v-for="(theme, index) in split ? [palette, split] : [palette]"
        :key="index"
        :class="{ 'is-second': index }"
        :style="{ background: theme.background, color: theme.ink }"
      >
        Aa
        <i v-if="!split || index" :style="{ background: theme.accent }" />
        <UiBaseIcon v-if="selected && index === (split ? 1 : 0)" :path="mdiCheck" w="w-4" h="h-4" :size="16" class="theme-tile__check" />
      </span>
    </span>
    <span class="theme-tile__name">{{ label }}</span>
  </button>
</template>

<style scoped>
.theme-tile {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 4px;
  padding: 4px;
  border-radius: 10px;
  font-size: 12px;
  line-height: 16px;
  text-align: start;
  color: var(--ink-muted);
  cursor: pointer;
}

.theme-tile:hover {
  background: color-mix(in srgb, var(--ink) 7%, transparent);
  color: var(--ink);
}

.theme-tile[aria-pressed="true"] {
  box-shadow: 0 0 0 2px var(--ink);
  color: var(--ink);
}

.theme-tile:focus-visible {
  outline: 2px solid var(--input-focus-ring);
  outline-offset: 3px;
}

.theme-tile__page {
  position: relative;
  display: block;
  height: 60px;
  overflow: hidden;
  border: 1px solid color-mix(in srgb, var(--ink) 18%, transparent);
  border-radius: 6px;
}

.theme-tile__page > span {
  position: absolute;
  inset: 0;
  padding: 6px 8px;
  font-family: Georgia, "Times New Roman", serif;
  font-size: 17px;
  line-height: 24px;
}

.theme-tile__page > .is-second {
  clip-path: polygon(100% 0, 100% 100%, 0 100%);
}

.theme-tile__page i {
  position: absolute;
  bottom: 9px;
  left: 8px;
  width: 24px;
  height: 6px;
  border-radius: 3px;
}

.theme-tile__page > .is-second i {
  right: 8px;
  left: auto;
}

.theme-tile__check {
  position: absolute;
  top: 8px;
  right: 6px;
}

.theme-tile__page > .is-second .theme-tile__check {
  top: 24px;
}

.theme-tile__name {
  padding: 0 0 2px 2px;
  overflow-wrap: anywhere;
  text-wrap: balance;
}
</style>
