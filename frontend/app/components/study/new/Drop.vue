<script setup lang="ts">
import { mdiTrayArrowUp } from '@mdi/js';

/** Where a file is chosen, or dropped. */
defineProps<{ title: string; about: string; accept?: string; testId?: string }>();
const emit = defineEmits<{ file: [file: File] }>();

const { over, pick, drop } = useFilePick((file) => emit('file', file));
const input = useTemplateRef<HTMLInputElement>('input');
defineExpose({ choose: () => input.value?.click() });
</script>

<template>
  <label class="drop" :class="{ 'is-over': over }" @dragover.prevent="over = true" @dragleave="over = false" @drop.prevent="drop">
    <input ref="input" type="file" class="sr-only" :accept="accept" :data-testid="testId" @change="pick" />
    <UiBaseIcon :path="mdiTrayArrowUp" w="w-7" h="h-7" :size="28" />
    <b>{{ title }}</b>
    <small>{{ about }}</small>
  </label>
</template>

<style scoped>
.drop {
  display: grid;
  place-content: center;
  justify-items: center;
  gap: 6px;
  padding: 24px 16px;
  border: 1px dashed var(--line-hover);
  border-radius: 8px;
  text-align: center;
  color: var(--ink-muted);
  cursor: pointer;
}

.drop:hover,
.drop.is-over {
  background: var(--surface-lift);
}

.drop.is-over {
  border-color: var(--ink);
}

.drop:focus-within {
  outline: 2px solid var(--input-focus-ring);
  outline-offset: 2px;
}

.drop b {
  font-size: 15px;
  font-weight: 600;
  color: var(--ink);
}

.drop small {
  max-width: 260px;
  font-size: 13px;
  line-height: 20px;
}

@media (max-width: 640px) {
  .drop {
    border-radius: 16px;
  }
}
</style>
