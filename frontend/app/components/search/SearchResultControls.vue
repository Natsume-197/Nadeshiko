<script setup lang="ts">
import { mdiKeyboardOutline } from '@mdi/js';

const shortcutsModal = ref<{ open: () => void } | null>(null);
const { t } = useI18n();
</script>

<template>
  <div class="flex items-center gap-3">
    <SearchModalKeyboardShortcuts ref="shortcutsModal" />
    <SearchTranslationVisibilityPreferences />
    <button type="button"
      class="nd-btn hidden lg:inline-flex"
      :title="t('shortcuts.title')"
      :aria-label="t('shortcuts.title')"
      @click="shortcutsModal?.open()"
    >
      <UiBaseIcon :path="mdiKeyboardOutline" :size="16" />
    </button>
  </div>
</template>
