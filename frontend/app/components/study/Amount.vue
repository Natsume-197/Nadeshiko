<script setup lang="ts">
/** A number that is typed, with what it counts after it. It stays inside its limits. */
const props = defineProps<{ label: string; unit: string; min: number; max: number }>();
const model = defineModel<number>({ required: true });

const { formatNumber } = useFormat();
/** What they are typing. */
const typed = ref<string | null>(null);

function begin(event: FocusEvent) {
  typed.value = String(model.value);
  void nextTick(() => (event.target as HTMLInputElement).select());
}
function commit() {
  const value = Number.parseInt((typed.value ?? '').replace(/\D/g, ''), 10);
  if (!Number.isNaN(value)) model.value = Math.min(props.max, Math.max(props.min, value));
}
function end() {
  commit();
  typed.value = null;
}
</script>

<template>
  <label class="amount">
    <input
      :value="typed ?? formatNumber(model)"
      :aria-label="label"
      inputmode="numeric"
      autocomplete="off"
      maxlength="6"
      @focus="begin"
      @input="typed = ($event.target as HTMLInputElement).value"
      @change="commit"
      @keydown.enter="commit"
      @blur="end"
    />
    {{ unit }}
  </label>
</template>

<style scoped>
.amount {
  display: flex;
  height: 36px;
  flex-shrink: 0;
  align-items: center;
  gap: 8px;
  padding-inline: 12px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--surface);
  font-size: 14px;
  color: var(--ink-muted);
  cursor: text;
}

.amount:focus-within {
  border-color: var(--input-focus-ring);
}

.amount input {
  width: 52px;
  border: 0;
  background: none;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  text-align: end;
  color: var(--ink);
}

.amount input:focus {
  outline: none;
}

@media (max-width: 640px) {
  .amount {
    border: 0;
    background: var(--surface-lift);
    font-size: 15px;
  }

  /* Any smaller and the iPhone zooms in. */
  .amount input {
    font-size: 16px;
    font-weight: 500;
  }
}
</style>
