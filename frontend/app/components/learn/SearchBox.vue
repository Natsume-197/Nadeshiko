<script setup lang="ts">
import { mdiClose, mdiMagnify } from '@mdi/js';

/**
 * The search box of the learn lists (kanji, vocabulary, grammar). Sends what is typed a moment after typing stops, or
 * at once on Enter, so the page can put it in the address.
 */
const props = defineProps<{ modelValue: string; surface?: 'grammar' | 'vocabulary' | 'kanji' }>();
const emit = defineEmits<{ 'update:modelValue': [value: string] }>();

const { t } = useI18n();
const DEBOUNCE_MS = 300;

const text = ref(props.modelValue);
watch(
  () => props.modelValue,
  (value) => {
    if (value !== text.value.trim()) text.value = value;
  },
);

let timer: ReturnType<typeof setTimeout> | undefined;
const send = () => {
  clearTimeout(timer);
  const value = text.value.trim();
  if (value !== props.modelValue) {
    if (value) usePostHog()?.capture('learn_searched', { surface: props.surface ?? null, query: value });
    emit('update:modelValue', value);
  }
};
const onInput = () => {
  clearTimeout(timer);
  timer = setTimeout(send, DEBOUNCE_MS);
};
const clear = () => {
  text.value = '';
  send();
};
onBeforeUnmount(() => clearTimeout(timer));
</script>

<template>
  <div class="learn-search">
    <UiBaseIcon :path="mdiMagnify" :size="18" class="learn-search__icon" />
    <input
      v-model="text"
      type="search"
      class="learn-search__input"
      :placeholder="t('common.search')"
      :aria-label="t('common.search')"
      autocomplete="off"
      spellcheck="false"
      data-testid="learn-search"
      @input="onInput"
      @keydown.enter.prevent="send"
    />
    <button v-if="text" type="button" class="learn-search__clear" :aria-label="t('searchRecents.clear')" @click="clear">
      <UiBaseIcon :path="mdiClose" :size="16" />
    </button>
  </div>
</template>

<style scoped>
.learn-search {
  position: relative;
  display: flex;
  align-items: center;
  width: min(100%, 280px);
}

.learn-search__icon {
  position: absolute;
  left: 12px;
  color: var(--ink-faint);
  pointer-events: none;
}

.learn-search__input {
  width: 100%;
  height: 38px;
  padding: 0 34px 0 36px;
  border: 1px solid var(--line);
  border-radius: 999px;
  background: var(--surface);
  font-size: 14px;
  color: var(--ink);
  transition: border-color 0.12s ease;
}

.learn-search__input::placeholder {
  color: var(--ink-faint);
}

.learn-search__input::-webkit-search-cancel-button {
  display: none;
}

.learn-search__input:focus {
  outline: none;
  border-color: var(--input-focus-ring);
}

.learn-search__clear {
  position: absolute;
  right: 8px;
  display: grid;
  place-items: center;
  width: 24px;
  height: 24px;
  border-radius: 999px;
  color: var(--ink-faint);
}

.learn-search__clear:hover {
  color: var(--ink);
}

@media (max-width: 640px) {
  .learn-search {
    width: 100%;
  }
}
</style>
