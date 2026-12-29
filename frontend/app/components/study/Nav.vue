<script setup lang="ts">
/** The pages of the study area, as tabs over all of them. */
const { t } = useI18n();
const localePath = useLocalePath();
const route = useRoute();

const pages = computed(() =>
  (
    [
      ['study', '/study'],
      ['browse', '/study/cards'],
      ['stats', '/study/stats'],
      ['settings', '/study/settings'],
    ] as const
  ).map(([id, path]) => ({ id, to: localePath(path), name: t(`study.nav.${id}`) })),
);
/** The pages that are reached from the start page are part of it. */
const PARTS = ['/study/import', '/study/listen'];
/** Somebody may write the language of the address any way: the router takes them all. */
const plain = (path: string) => path.replace(/\/$/, '').toLowerCase();
const isCurrent = (to: string) => {
  const path = plain(route.path);
  return (PARTS.some((page) => plain(localePath(page)) === path) ? plain(localePath('/study')) : path) === plain(to);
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
