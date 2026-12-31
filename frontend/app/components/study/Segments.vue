<script setup lang="ts" generic="T extends string | number">
/** One of a few, side by side in a box. */
defineProps<{
  options: ReadonlyArray<{ value: T; label: string }>;
  label: string;
  /** For the head of a box. */
  small?: boolean;
  /** Too many for the width of a phone: there they go on in another line. */
  wraps?: boolean;
  disabled?: boolean;
  testId?: string;
}>();
const model = defineModel<T>({ required: true });
const group = useId();
</script>

<template>
  <div class="segments" :class="{ 'is-small': small, 'is-wrapping': wraps }" role="radiogroup" :aria-label="label" :data-testid="testId">
    <label v-for="option in options" :key="option.value" :class="{ 'is-chosen': option.value === model }">
      <input v-model="model" type="radio" :name="group" :disabled="disabled" :value="option.value" class="sr-only" :data-testid="testId ? `${testId}-${option.value}` : undefined" />
      {{ option.label }}
    </label>
  </div>
</template>

<style scoped>
.segments {
  display: flex;
  gap: 2px;
  padding: 3px;
  border: 1px solid var(--line);
  border-radius: 8px;
}

.segments label {
  position: relative;
  display: flex;
  height: 28px;
  align-items: center;
  justify-content: center;
  padding-inline: 12px;
  border-radius: 6px;
  font-size: 13px;
  white-space: nowrap;
  color: var(--ink-muted);
  cursor: pointer;
}

.segments label:hover {
  color: var(--ink);
}

.segments .is-chosen {
  background: var(--lift-strong);
  font-weight: 600;
  color: var(--ink);
}

.segments label:has(:focus-visible) {
  outline: 2px solid var(--input-focus-ring);
  outline-offset: 1px;
}

.segments.is-small {
  padding: 2px;
}

.is-small label {
  height: 24px;
  padding-inline: 9px;
  font-size: 12px;
}

@media (max-width: 640px) {
  .segments {
    padding: 4px;
    border: 0;
    border-radius: 12px;
    background: var(--study-panel);
  }

  .segments label {
    height: 36px;
    flex: 1 1 auto;
    padding-inline: 6px;
    border-radius: 9px;
    font-size: 14px;
  }

  .segments.is-wrapping {
    flex-wrap: wrap;
    gap: 6px;
    padding: 0;
    background: none;
  }

  .is-wrapping label {
    flex: 0 1 auto;
    padding-inline: 12px;
    background: var(--study-panel);
  }

  .segments.is-small {
    padding: 2px;
    border-radius: 9px;
    background: color-mix(in srgb, var(--ink) 5%, transparent);
  }

  .is-small label {
    height: 30px;
    padding-inline: 10px;
    border-radius: 7px;
    font-size: 13px;
  }
}
</style>
