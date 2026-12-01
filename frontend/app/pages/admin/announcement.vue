<script setup lang="ts">
/** The site banner moved to the Send page; keep old links working. */
const localePath = useLocalePath();
await navigateTo(localePath({ path: '/admin/send', query: { tab: 'banner' } }), { redirectCode: 301, replace: true });
</script>

<template>
  <div />
</template>
