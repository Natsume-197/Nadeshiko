<script setup lang="ts">
import { buildMediaPath } from '~/utils/routes';

const route = useRoute();
const localePath = useLocalePath();
// The episode list lives on the title page's Episodes tab: open that tab rather than the overview.
await navigateTo(
  { path: localePath(buildMediaPath(String(route.params.slug))), query: { ...route.query, tab: 'episodes' } },
  { redirectCode: 301, replace: true },
);
</script>

<template>
  <div />
</template>
