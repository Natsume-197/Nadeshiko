<script setup lang="ts">
import { mdiCheck } from '@mdi/js';

/** One of a list where several can be chosen. */
defineProps<{ name: string; about?: string; aboutLang?: string; chosen: boolean; disabled?: boolean }>();
</script>

<template>
  <button type="button" class="pick" :class="{ 'is-on': chosen }" :aria-pressed="chosen" :disabled="disabled">
    <slot />
    <span class="pick__name"><b>{{ name }}</b><small v-if="about" :lang="aboutLang">{{ about }}</small></span>
    <i><UiBaseIcon v-if="chosen" :path="mdiCheck" w="w-[15px]" h="h-[15px]" :size="15" /></i>
  </button>
</template>

<style scoped>
.pick {
  display: flex;
  width: 100%;
  min-height: 68px;
  align-items: center;
  gap: 16px;
  padding: 11px 20px;
  border: 1px solid var(--line);
  border-radius: 8px;
  text-align: start;
}

.pick:hover:not(:disabled) {
  background: var(--surface-lift);
}

.pick.is-on {
  border-color: var(--ink);
}

.pick:disabled {
  opacity: 0.45;
}

.pick__name {
  min-width: 0;
  flex: 1;
}

.pick b {
  display: block;
  font-size: 16px;
  font-weight: 600;
  line-height: 24px;
  overflow-wrap: anywhere;
}

.pick small {
  display: block;
  font-size: 14px;
  line-height: 20px;
  color: var(--ink-muted);
}

.pick i {
  display: grid;
  width: 22px;
  height: 22px;
  flex-shrink: 0;
  place-items: center;
  border: 1.5px solid var(--ink-faint);
  border-radius: 50%;
}

.pick.is-on i {
  border-color: var(--ink);
  background: var(--ink);
  color: var(--background);
}

.pick:disabled i {
  visibility: hidden;
}

@media (max-width: 640px) {
  .pick {
    min-height: 64px;
    padding: 10px 16px;
    border-color: transparent;
    border-radius: 16px;
    background: var(--study-panel);
  }

  .pick small {
    font-size: 13px;
    line-height: 18px;
  }
}
</style>
