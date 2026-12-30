<script setup lang="ts">
import ThemeSettings from '~/components/user/ThemeSettings.vue';

/** The themes over any page of the site, which changes behind as they are chosen. */
const { t } = useI18n();
const isOpen = useThemeWindow();
const folded = ref(false);
</script>

<template>
  <CommonFloatingWindow
    v-model:folded="folded"
    over
    class="theme-window yomitan-ignore"
    :title="t('accountSettings.tabs.themes')"
    data-testid="theme-window"
    @close="isOpen = false"
    @escape="isOpen = false"
  >
    <ThemeSettings />
  </CommonFloatingWindow>
</template>

<style scoped>
/* Nothing shows between the note and the foot of the window. */
.theme-window :deep(.theme-settings__plus) {
  box-shadow: 0 16px 0 var(--background);
}
</style>
