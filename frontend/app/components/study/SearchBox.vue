<script setup lang="ts">
import { mdiMagnify } from '@mdi/js';

/** Where a list is searched, with what narrows it: what is chosen by its name in `picks`, and the rest in `menus`. */
defineProps<{ label: string; placeholder: string; testId?: string }>();
const text = defineModel<string>({ required: true });
</script>

<template>
  <div class="study-search nd-study-box">
    <label class="study-search__text">
      <UiBaseIcon :path="mdiMagnify" w="w-5" h="h-5" :size="20" class="study-search__icon" />
      <span class="sr-only">{{ label }}</span>
      <input
        v-model="text"
        type="search"
        :placeholder="placeholder"
        maxlength="100"
        autocomplete="off"
        autocapitalize="off"
        spellcheck="false"
        enterkeyhint="search"
        :data-testid="testId"
      />
    </label>
    <div class="study-search__picks"><slot name="picks" /></div>
    <div class="study-search__menus"><slot name="menus" /></div>
  </div>
</template>

<style scoped>
.study-search {
  display: flex;
  min-height: 54px;
  align-items: center;
  gap: 8px;
  padding: 0 14px 0 20px;
}

.study-search__text {
  display: flex;
  min-width: 0;
  height: 44px;
  flex: 1;
  align-items: center;
  gap: 12px;
  color: var(--ink-faint);
}

.study-search__text:focus-within {
  color: var(--ink);
}

.study-search__text input {
  min-width: 0;
  flex: 1;
  outline: none;
  background: none;
  font-size: 15px;
  color: var(--ink);
}

.study-search__text input::placeholder {
  color: var(--ink-faint);
}

.study-search__text input::-webkit-search-cancel-button {
  display: none;
}

.study-search__icon {
  flex-shrink: 0;
}

.study-search__picks,
.study-search__menus {
  display: flex;
  min-width: 0;
  gap: 8px;
}

.study-search__picks :deep(.nd-study-select) {
  border-color: transparent;
  background: none;
}

.study-search__picks :deep(.nd-study-select:hover),
.study-search__picks :deep([aria-expanded='true']) {
  background: var(--surface-lift);
}

.study-search :deep(.is-on) {
  background: var(--lift-strong);
  color: var(--ink);
}

@media (max-width: 720px) {
  .study-search {
    flex-wrap: wrap;
    gap: 0 8px;
    padding: 4px 14px 8px;
  }

  .study-search__text {
    flex-basis: 100%;
  }

  .study-search__picks {
    flex: 1 1 50%;
    margin-inline-start: -12px;
  }
}

/* On a phone each of them is a surface of its own. */
@media (max-width: 640px) {
  .study-search {
    min-height: 0;
    padding: 0;
    border-radius: 0;
    background: none;
  }

  .study-search__text {
    height: 48px;
    margin-bottom: 10px;
    padding-inline: 16px;
    border-radius: 14px;
    background: var(--study-panel);
  }

  .study-search__text input {
    font-size: 16px;
  }

  .study-search__picks {
    margin-inline-start: 0;
  }

  .study-search__picks :deep(.nd-study-select) {
    height: 42px;
    padding-inline: 14px 10px;
    border-radius: 12px;
    background: var(--study-panel);
    font-weight: 500;
    color: var(--ink);
  }

  .study-search :deep(.nd-study-icon) {
    width: 42px;
    height: 42px;
  }
}

@media (max-width: 350px) {
  .study-search :deep(.nd-study-icon) {
    width: 38px;
  }
}
</style>
