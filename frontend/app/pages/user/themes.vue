<script setup lang="ts">
// The themes have a window now, over any page: the old address opens it over the settings.
definePageMeta({
  middleware: defineNuxtRouteMiddleware(() =>
    navigateTo({ path: useLocalePath()('/user/settings'), hash: '#themes' }, { replace: true }),
  ),
});
</script>

<template>
  <div />
</template>
