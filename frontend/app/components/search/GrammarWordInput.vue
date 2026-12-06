<script setup lang="ts">
import { ref } from 'vue';
/** Native v-model owns IME composition: never reflect intermediate kana through the parent/chip. */
const word = defineModel<string>({ default: '' });
const emit = defineEmits<{ apply: []; exit: [] }>();
const composing = ref(false);

function onKeydown(event: KeyboardEvent) {
  // Some IMEs report 229 instead of isComposing; Enter/Escape belong to their candidate window.
  if (composing.value || event.isComposing || event.keyCode === 229) return;
  if (event.key === 'Enter') {
    event.preventDefault();
    emit('apply');
  } else if (event.key === 'Escape' || (event.key === 'Backspace' && !word.value)) {
    event.preventDefault();
    event.stopPropagation();
    emit('exit');
  }
}
</script>

<template>
  <input v-model="word" type="text" lang="ja" autocomplete="off"
    @compositionstart="composing = true"
    @compositionend="composing = false"
    @keydown="onKeydown" />
</template>
