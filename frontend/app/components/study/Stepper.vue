<script setup lang="ts">
import { mdiMinus, mdiPlus } from '@mdi/js';

/** A number with a button at each side of it. It can be typed too, and stays inside its limits. */
const props = withDefaults(
  defineProps<{
    label: string;
    min: number;
    max: number;
    step?: number;
    /** How a number reads when nobody is typing it, such as "8 cards" or "Never". */
    text?: (value: number) => string;
  }>(),
  { step: 1, text: undefined },
);
const model = defineModel<number>({ required: true });

const { t } = useI18n();
/** What they are typing. */
const typed = ref<string | null>(null);
watch(model, (value) => {
  if (typed.value !== null) typed.value = String(value);
});
const said = computed(() => props.text?.(model.value) ?? String(model.value));
const shown = computed(() => typed.value ?? said.value);

function set(value: number) {
  model.value = Math.min(props.max, Math.max(props.min, value));
  if (typed.value !== null) typed.value = String(model.value);
}
function begin(event: FocusEvent) {
  typed.value = String(model.value);
  void nextTick(() => (event.target as HTMLInputElement).select());
}
function commit() {
  const value = Number.parseInt(typed.value ?? '', 10);
  set(Number.isNaN(value) ? model.value : value);
}
</script>

<template>
  <fieldset class="stepper" :aria-label="label">
    <button type="button" :aria-label="t('study.fields.less')" :disabled="model <= min" @click="set(model - step)">
      <UiBaseIcon :path="mdiMinus" w="w-[18px]" h="h-[18px]" :size="18" />
    </button>
    <div class="stepper__value" :class="{ 'is-text': text }">
      <!-- A field is not as wide as what is in it by itself. -->
      <span v-if="text" aria-hidden="true">{{ said }}</span>
      <input
        :value="shown"
        inputmode="numeric"
        autocomplete="off"
        maxlength="4"
        :aria-label="label"
        @focus="begin"
        @input="typed = ($event.target as HTMLInputElement).value"
        @change="commit"
        @blur="typed = null"
      />
    </div>
    <button type="button" :aria-label="t('study.fields.more')" :disabled="model >= max" @click="set(model + step)">
      <UiBaseIcon :path="mdiPlus" w="w-[18px]" h="h-[18px]" :size="18" />
    </button>
  </fieldset>
</template>

<style scoped>
.stepper {
  display: flex;
  min-width: 130px;
  height: 36px;
  flex-shrink: 0;
  align-items: center;
  padding-inline: 2px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--surface);
}

.stepper:focus-within {
  border-color: var(--input-focus-ring);
}

.stepper button {
  display: grid;
  width: 30px;
  height: 30px;
  flex-shrink: 0;
  place-items: center;
  border-radius: 6px;
  color: var(--ink-faint);
}

.stepper button:hover:not(:disabled) {
  background: var(--surface-lift);
  color: var(--ink);
}

.stepper button:disabled {
  opacity: 0.4;
}

.stepper__value {
  display: grid;
  min-width: 0;
  flex: 1;
  align-items: center;
  font-size: 14px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.stepper__value.is-text {
  font-weight: 500;
}

.stepper__value > * {
  grid-area: 1 / 1;
}

.stepper__value > span {
  padding-inline: 6px;
  white-space: nowrap;
  visibility: hidden;
}

.stepper input {
  width: 0;
  min-width: 100%;
  border: 0;
  background: none;
  text-align: center;
  color: var(--ink);
}

.stepper input:focus {
  outline: none;
}

@media (max-width: 640px) {
  .stepper {
    min-width: 118px;
    border: 0;
    border-radius: 10px;
    background: var(--surface-lift);
  }

  .stepper button {
    width: 36px;
    height: 36px;
    color: var(--ink);
  }

  /* Any smaller and the iPhone zooms in. */
  .stepper__value {
    font-size: 16px;
    font-weight: 500;
  }
}
</style>
