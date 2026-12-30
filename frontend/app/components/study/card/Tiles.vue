<script setup lang="ts" generic="T extends string">
/** One of a few that are easier to see than to read: each has a drawing, in the slot, over its name. */
defineProps<{ options: ReadonlyArray<{ value: T; label: string }>; name: string; testId?: string }>();
const model = defineModel<T>({ required: true });
const group = useId();
</script>

<template>
  <div class="tiles" role="radiogroup" :aria-label="name" :data-testid="testId">
    <label v-for="{ value, label } in options" :key="value" class="tile" :class="{ 'is-chosen': value === model }">
      <input v-model="model" type="radio" :name="group" :value="value" class="sr-only" :data-testid="testId ? `${testId}-${value}` : undefined" />
      <span class="tile__box" aria-hidden="true"><slot :value="value" /></span>
      {{ label }}
    </label>
  </div>
</template>

<style scoped>
.tiles {
  display: grid;
  grid-auto-columns: minmax(0, 1fr);
  grid-auto-flow: column;
  gap: 8px;
}

.tile {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  line-height: 1.3;
  text-align: center;
  color: var(--ink-muted);
  cursor: pointer;
}

.tile__box {
  display: flex;
  width: 100%;
  height: 72px;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 5px;
  overflow: hidden;
  padding: 7px;
  border: 1px solid var(--line);
  border-radius: 10px;
  background: color-mix(in srgb, var(--ink) 5%, var(--background));
}

.tile:hover .tile__box {
  border-color: var(--ink-faint);
}

.tile.is-chosen {
  color: var(--ink);
}

.tile.is-chosen .tile__box {
  border-color: var(--accent);
  box-shadow: inset 0 0 0 1px var(--accent);
}

.tile:has(:focus-visible) .tile__box {
  outline: 2px solid var(--input-focus-ring);
  outline-offset: 2px;
}
</style>
