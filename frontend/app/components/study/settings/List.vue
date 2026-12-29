<script setup lang="ts">
/** Some lines of a window, with the name of what they are of when there are more. */
defineProps<{ title?: string }>();
const id = useId();
</script>

<template>
  <section class="setting-list" :aria-labelledby="title ? id : undefined">
    <h3 v-if="title" :id="id">{{ title }}</h3>
    <slot />
  </section>
</template>

<style scoped>
.setting-list > h3 {
  margin: 18px 0 2px;
  font-size: 13px;
  font-weight: 400;
  line-height: 20px;
  color: var(--ink-faint);
}

.setting-list > :deep(:is(.study-line, .door)) {
  padding: 10px 0;
  border-top: 0;
  border-bottom: 1px solid var(--study-line);
}

.setting-list:last-child > :deep(:last-child) {
  border-bottom: 0;
}

/* The first one is as near to the title of the window as anything else. */
.setting-list:first-child > :deep(.study-line:first-child),
.setting-list:first-child > h3 {
  margin-top: -12px;
}

.setting-list:last-child > :deep(.study-line:last-child) {
  margin-bottom: -12px;
}

.setting-list :deep(.study-line__row) {
  min-height: 43px;
}

.setting-list :deep(.nd-study-btn) {
  height: 36px;
  flex-shrink: 0;
  padding-inline: 16px;
  border-radius: 8px;
  font-size: 14px;
}

.setting-list :deep(:is(.study-line__name, .door__name)) {
  font-weight: 500;
}

@media (max-width: 640px) {
  .setting-list :deep(.study-line__name) {
    font-size: 15px;
  }

  /* There is no box around the lines here. */
  .setting-list :deep(.nd-study-select) {
    height: 36px;
    padding-inline: 12px 8px;
    border: 1px solid var(--line);
    background: var(--surface);
    font-size: 14px;
    font-weight: 500;
    color: var(--ink);
  }

  .setting-list:first-child > :deep(.study-line:first-child),
  .setting-list:first-child > h3 {
    margin-top: 0;
  }

  .setting-list:last-child > :deep(.study-line:last-child) {
    margin-bottom: 0;
  }
}
</style>
