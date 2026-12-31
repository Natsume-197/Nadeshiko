<script setup lang="ts">
/** The two ways to look through what the reader studies: their cards and what they answered to them. */
const { t } = useI18n();
const localePath = useLocalePath();
const route = useRoute();

const isHistory = computed(() => /\/study\/history\/?$/i.test(route.path));
const views = computed(() => [
  { path: '/study/cards', name: t('study.answers.cards'), isHere: !isHistory.value },
  { path: '/study/history', name: t('study.answers.title'), isHere: isHistory.value },
]);
</script>

<template>
  <nav class="views" :aria-label="t('study.answers.show')" data-testid="study-views">
    <NuxtLink v-for="view in views" :key="view.path" :to="localePath(view.path)" :aria-current="view.isHere ? 'page' : undefined">{{ view.name }}</NuxtLink>
  </nav>
</template>

<style scoped>
/* As one of a few, side by side in a box, but each leads to its page. */
.views {
  display: flex;
  width: fit-content;
  gap: 2px;
  margin-bottom: 16px;
  padding: 3px;
  border: 1px solid var(--line);
  border-radius: 8px;
}

.views a {
  display: flex;
  height: 28px;
  align-items: center;
  justify-content: center;
  padding-inline: 14px;
  border-radius: 6px;
  font-size: 13px;
  white-space: nowrap;
  color: var(--ink-muted);
}

.views a:hover {
  color: var(--ink);
}

.views [aria-current] {
  background: var(--lift-strong);
  font-weight: 600;
  color: var(--ink);
}

@media (max-width: 640px) {
  .views {
    width: auto;
    margin-bottom: 12px;
    padding: 4px;
    border: 0;
    border-radius: 12px;
    background: var(--study-panel);
  }

  .views a {
    height: 36px;
    flex: 1;
    border-radius: 9px;
    font-size: 14px;
  }
}
</style>
