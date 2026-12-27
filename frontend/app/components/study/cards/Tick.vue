<script setup lang="ts">
/** The box that picks a card, or all those of a page. What is in its place until it shows goes in the slot; whoever has it
 * says with `--tick` when that is. */
defineProps<{ checked: boolean; some?: boolean; label: string; testId: string }>();
const emit = defineEmits<{ pick: [on: boolean] }>();
</script>

<template>
  <label class="card-tick">
    <span class="sr-only">{{ label }}</span>
    <span v-if="$slots.default" class="card-tick__mark"><slot /></span>
    <input
      type="checkbox"
      :checked="checked"
      :indeterminate="some"
      :data-testid="testId"
      @change="emit('pick', ($event.target as HTMLInputElement).checked)"
    />
  </label>
</template>

<style scoped>
.card-tick {
  display: grid;
  width: 48px;
  align-self: stretch;
  flex-shrink: 0;
  place-items: center;
  cursor: pointer;
}

.card-tick > * {
  grid-area: 1 / 1;
}

.card-tick__mark {
  display: grid;
  place-items: center;
  opacity: calc(1 - var(--tick, 1));
}

.card-tick:has(:focus-visible) {
  --tick: 1;
}

.card-tick input {
  display: grid;
  opacity: var(--tick, 1);
  width: 18px;
  height: 18px;
  place-items: center;
  border: 1px solid color-mix(in srgb, var(--ink) 40%, transparent);
  border-radius: 5px;
  appearance: none;
  cursor: pointer;
}

.card-tick input::before {
  content: '';
  width: 11px;
  height: 11px;
  background: var(--background);
  opacity: 0;
  clip-path: polygon(14% 47%, 3% 59%, 38% 92%, 98% 22%, 86% 10%, 37% 68%);
}

.card-tick input:is(:checked, :indeterminate) {
  border-color: var(--ink);
  background: var(--ink);
}

.card-tick input:is(:checked, :indeterminate)::before {
  opacity: 1;
}

.card-tick input:indeterminate::before {
  height: 2px;
  clip-path: none;
}

@media (max-width: 720px) {
  .card-tick {
    width: 40px;
  }
}
</style>
