<script setup lang="ts">
import GeneralSettings from '~/components/user/GeneralSettings.vue';

const route = useRoute();
const localePath = useLocalePath();
const isChoosingTheme = useThemeWindow();

// Preserve old bookmarks and external links that pointed at `/user/settings#connections`
// before Patreon connections moved to `/user/connections`.
onMounted(() => {
  if (route.hash === '#connections') {
    void navigateTo(localePath('/user/connections'), { replace: true });
  }
  // From `/user/themes`. Without the hash, a reload does not open them again.
  if (route.hash === '#themes') {
    isChoosingTheme.value = true;
    void navigateTo(localePath('/user/settings'), { replace: true });
  }
});
</script>

<template>
  <GeneralSettings />
</template>
