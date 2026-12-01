<script setup lang="ts">
/** Sending moved to /admin/send and the per-kind settings to /admin/automatic; keep old links (and `userId`) working. */
const route = useRoute();
const localePath = useLocalePath();
const { tab, ...rest } = route.query;
await navigateTo(
  localePath(
    tab === 'registry'
      ? { path: '/admin/automatic' }
      : { path: '/admin/send', query: { ...rest, tab: 'notification' } },
  ),
  { redirectCode: 301, replace: true },
);
</script>

<template>
  <div />
</template>
