<script setup lang="ts">
/** The pages of the study area, as tabs over all of them. */
const { t } = useI18n();
const localePath = useLocalePath();
const route = useRoute();

const pages = computed(() =>
  (
    [
      ['study', '/srs'],
      ['browse', '/srs/cards'],
      ['stats', '/srs/stats'],
      ['settings', '/srs/settings'],
    ] as const
  ).map(([id, path]) => ({ id, to: localePath(path), name: t(`study.nav.${id}`) })),
);
/** The pages that are reached from another one are part of it. */
const PARTS: Record<string, string> = {
  '/srs/import': '/srs',
  '/srs/listen': '/srs',
  '/srs/history': '/srs/cards',
};
/** Somebody may write the language of the address any way: the router takes them all. */
const plain = (path: string) => path.replace(/\/$/, '').toLowerCase();
const isCurrent = (to: string) => {
  const path = plain(route.path);
  const [, whole = path] = Object.entries(PARTS).find(([page]) => plain(localePath(page)) === path) ?? [];
  return plain(whole === path ? path : localePath(whole)) === plain(to);
};
</script>

<template>
  <nav class="study-nav nd-study-tabs" :aria-label="t('study.title')">
    <NuxtLink
      v-for="page in pages"
      :key="page.id"
      :to="page.to"
      :aria-current="isCurrent(page.to) ? 'page' : undefined"
      :data-testid="`study-nav-${page.id}`"
    >{{ page.name }}</NuxtLink>
  </nav>
</template>
