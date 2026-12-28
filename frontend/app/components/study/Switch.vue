<script setup lang="ts">
defineProps<{ label: string }>();
const model = defineModel<boolean>({ required: true });
</script>

<template>
  <button type="button" role="switch" class="switch" :aria-checked="model" :aria-label="label" @click="model = !model"><i /></button>
</template>

<style scoped>
.switch {
  position: relative;
  width: 40px;
  height: 24px;
  flex-shrink: 0;
  padding: 3px;
  border-radius: 12px;
  background: color-mix(in srgb, var(--ink) 24%, var(--study-panel));
  transition: background-color 150ms ease;
}

.switch[aria-checked='true'] {
  background: var(--accent);
}

.switch i {
  display: block;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: #fff;
  transition: margin 150ms ease;
}

.switch[aria-checked='true'] i {
  margin-inline-start: 16px;
}

.switch:disabled {
  opacity: 0.45;
}

/* Bigger for a finger. */
.switch::before {
  position: absolute;
  inset: -10px -4px;
  content: '';
}
</style>
