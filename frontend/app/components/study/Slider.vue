<script setup lang="ts">
/** A line to choose a number along. `mark` is where something else is, such as what they have now. */
const props = withDefaults(defineProps<{ label: string; min: number; max: number; step?: number; mark?: number; text?: string }>(), { step: 1 });
const model = defineModel<number>({ required: true });
const emit = defineEmits<{ done: [value: number] }>();

const along = (value: number) => ((value - props.min) / (props.max - props.min)) * 100;
const place = computed(() => ({
  '--at': `${along(model.value)}%`,
  '--mark': `${props.mark === undefined ? 0 : along(Math.max(props.min, props.mark))}%`,
}));
</script>

<template>
  <input
    v-model.number="model"
    type="range"
    class="slider"
    :class="{ 'is-marked': mark !== undefined }"
    :min="min"
    :max="max"
    :step="step"
    :style="place"
    :aria-label="label"
    :aria-valuetext="text"
    @change="emit('done', model)"
  />
</template>

<style scoped>
.slider {
  display: block;
  width: 100%;
  height: 6px;
  margin: 0;
  appearance: none;
  border-radius: 99px;
  background:
    linear-gradient(var(--study-due), var(--study-due)) 0 0 / var(--at) 100% no-repeat,
    var(--study-track);
  cursor: pointer;
}

/* What there is already, and what it would add. */
.slider.is-marked {
  background:
    linear-gradient(var(--study-due), var(--study-due)) 0 0 / var(--mark) 100% no-repeat,
    linear-gradient(var(--study-new), var(--study-new)) 0 0 / var(--at) 100% no-repeat,
    var(--study-track);
}

[dir='rtl'] .slider {
  transform: scaleX(-1);
}

.slider::-webkit-slider-thumb {
  width: 26px;
  height: 26px;
  appearance: none;
  border: 3px solid var(--study-panel);
  border-radius: 50%;
  background: var(--ink);
}

.slider::-moz-range-thumb {
  width: 20px;
  height: 20px;
  border: 3px solid var(--study-panel);
  border-radius: 50%;
  background: var(--ink);
}

.slider:focus-visible {
  outline: 2px solid var(--input-focus-ring);
  outline-offset: 8px;
}
</style>
