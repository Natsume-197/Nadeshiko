<script setup lang="ts">
import { mdiChevronRight } from '@mdi/js';

/** One of the ways to go on: a press leads to what comes next. */
defineProps<{
  chevron?: boolean;
  /** It is beside others, where there is room: its icon goes over its name. */
  tile?: boolean;
  name: string;
  about: string;
  icon: string;
  /** What it stands out with among the others. */
  tone?: 'red' | 'green' | 'yellow' | 'blue' | 'plain';
  /** How many are chosen in it. */
  chosen?: number;
}>();

const { t } = useI18n();
</script>

<template>
  <button type="button" class="way" :class="[`is-${tone ?? 'plain'}`, { 'is-tile': tile }]">
    <UiBaseIcon :path="icon" w="w-7" h="h-7" :size="28" class="way__icon" />
    <span class="way__name"><b>{{ name }}<slot /></b><small>{{ about }}</small></span>
    <span v-if="chosen" class="way__chosen" :aria-label="t('study.new.chosen', { count: chosen }, chosen)">{{ chosen }}</span>
    <UiBaseIcon v-if="chevron" :path="mdiChevronRight" :size="18" w="w-5" h="h-5" class="hidden shrink-0 text-ink-muted sm:inline-flex" />
  </button>
</template>

<style scoped>
.way {
  display: flex;
  width: 100%;
  min-height: 80px;
  align-items: center;
  gap: 20px;
  padding: 14px 20px;
  border: 1px solid var(--line);
  border-radius: 8px;
  text-align: start;
  transition:
    background-color 150ms ease,
    border-color 150ms ease;
}

.way:hover {
  border-color: var(--line-hover);
  background: var(--surface-lift);
}

.way__icon {
  flex-shrink: 0;
  color: var(--ink-muted);
}

.is-red .way__icon {
  color: var(--study-learn);
}

.is-green .way__icon {
  color: var(--study-due);
}

.is-blue .way__icon {
  color: var(--study-new);
}

.is-yellow .way__icon {
  color: var(--study-paused);
}

.way__name {
  min-width: 0;
  flex: 1;
}

.way b {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 10px;
  font-size: 16px;
  font-weight: 600;
  line-height: 24px;
}

.way small {
  display: block;
  font-size: 14px;
  line-height: 20px;
  text-wrap: balance;
  color: var(--ink-muted);
}

.way__chosen {
  display: grid;
  min-width: 22px;
  height: 22px;
  place-items: center;
  padding-inline: 6px;
  border-radius: 99px;
  background: var(--ink);
  font-size: 13px;
  font-weight: 700;
  color: var(--background);
}

@media (min-width: 641px) {
  .way.is-tile {
    height: 100%;
    flex-direction: column;
    align-items: flex-start;
    gap: 10px;
    padding: 16px;
  }
}

@media (max-width: 640px) {
  .way {
    min-height: 72px;
    gap: 14px;
    padding: 16px;
    border-color: transparent;
    border-radius: 16px;
    background: var(--study-panel);
  }

  .way small {
    font-size: 13px;
    line-height: 18px;
  }
}
</style>
