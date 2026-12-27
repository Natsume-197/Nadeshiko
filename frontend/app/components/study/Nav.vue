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
  <nav class="study-nav" :aria-label="t('study.title')">
    <NuxtLink
      v-for="page in pages"
      :key="page.id"
      :to="page.to"
      class="study-nav__link"
      :aria-current="isCurrent(page.to) ? 'page' : undefined"
      :data-testid="`study-nav-${page.id}`"
    >{{ page.name }}</NuxtLink>
  </nav>
</template>

<style scoped>
.study-nav {
  display: flex;
  gap: 28px;
  border-bottom: 1px solid var(--line);
}

.study-nav__link {
  margin-bottom: -1px;
  padding: 10px 0 12px;
  border-bottom: 2px solid transparent;
  font-size: 15px;
  font-weight: 500;
  line-height: 1.45;
  color: var(--ink-muted);
}

.study-nav__link:hover {
  color: var(--ink);
}

.study-nav__link[aria-current] {
  border-color: var(--accent);
  font-weight: 600;
  color: var(--ink);
}

/* From one side of the screen to the other, each as wide as the rest while its name fits. */
@media (max-width: 640px) {
  .study-nav {
    gap: 0;
    margin-inline: -16px;
    padding-inline: 8px;
  }

  .study-nav__link {
    min-width: max-content;
    flex: 1 1 0;
    padding: 14px 4px 13px;
    text-align: center;
  }
}
</style>
