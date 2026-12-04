<script setup lang="ts">
import type { RouteLocationRaw } from 'vue-router';

/**
 * The row of levels or groups pinned at the top of the learn lists (kanji, vocabulary, grammar): one pill link per
 * level, each in its level's colour (`.nd-level`), with an optional count. On a phone it is one scrolling line and
 * keeps the open level in view.
 */
export interface LevelRowItem {
  /** The level or group id, also the `.nd-level` colour key (`n5`…`n1`; others fall back to the accent). */
  id: string;
  label: string;
  count?: string;
  /** Tooltip, when the label alone does not say what the pill is. */
  title?: string;
  to: RouteLocationRaw;
}

const props = defineProps<{
  items: LevelRowItem[];
  current: string;
  label: string;
  testId?: string;
}>();

const row = ref<HTMLElement | null>(null);
const showCurrent = () => {
  row.value?.querySelector<HTMLElement>('[aria-current="page"]')?.scrollIntoView({ block: 'nearest', inline: 'center' });
};
onMounted(showCurrent);
watch(
  () => props.current,
  () => nextTick(showCurrent),
);
</script>

<template>
  <nav ref="row" class="level-row" :aria-label="label">
    <NuxtLink
      v-for="item in items"
      :key="item.id"
      :to="item.to"
      class="level-row__item nd-level"
      :data-level="item.id"
      :aria-current="item.id === current ? 'page' : undefined"
      :title="item.title"
      :data-testid="testId"
    >{{ item.label }}<span v-if="item.count" class="level-row__count">{{ item.count }}</span></NuxtLink>
  </nav>
</template>

<style scoped>
/* Pinned while scrolling: N1 alone is a thousand kanji or three thousand words, and the next level should stay one
   click away. */
.level-row {
  position: sticky;
  top: 0;
  z-index: 10;
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin: 0 -8px 12px;
  padding: 10px 8px;
  background: color-mix(in srgb, var(--background) 92%, transparent);
  backdrop-filter: blur(8px);
}

.level-row__item {
  flex-shrink: 0;
  padding: 5px 14px;
  border: 1px solid var(--line);
  border-radius: 999px;
  font-size: 14px;
  font-weight: 600;
  color: var(--ink-muted);
  transition:
    border-color 0.12s ease,
    color 0.12s ease;
}

.level-row__item:hover {
  border-color: var(--level);
  color: var(--ink);
}

.level-row__item[aria-current='page'] {
  border-color: color-mix(in srgb, var(--level) 45%, transparent);
  background: color-mix(in srgb, var(--level) 14%, transparent);
  color: var(--level);
}

.level-row__item:focus-visible {
  outline: 2px solid var(--input-focus-ring);
  outline-offset: 2px;
}

.level-row__count {
  margin-left: 7px;
  font-size: 12px;
  opacity: 0.75;
  font-variant-numeric: tabular-nums;
}

@media (max-width: 640px) {
  /* One scrolling line: wrapped, the pinned row would cover half a phone screen (Kanken is four rows, strokes five). */
  .level-row {
    flex-wrap: nowrap;
    overflow-x: auto;
    margin: 0 -16px 12px;
    padding: 10px 16px;
    scrollbar-width: none;
  }
}
</style>
