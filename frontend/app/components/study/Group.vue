<script setup lang="ts">
/** Some lines that go together, in a box with their name. On a phone the name is over the box. */
defineProps<{
  title: string;
  /** It is a part of a page, and not of a window. */
  page?: boolean;
}>();
const id = useId();
</script>

<template>
  <section class="study-group" :class="{ 'is-page': page }" :aria-labelledby="id">
    <header class="study-group__head">
      <component :is="page ? 'h2' : 'h3'" :id="id" class="study-group__title">{{ title }}</component>
      <slot name="side" />
    </header>
    <div class="study-group__lines"><slot /></div>
  </section>
</template>

<style scoped>
.study-group {
  min-width: 0;
  overflow: hidden;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--study-panel);
}

.study-group__head {
  display: flex;
  height: 52px;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding-inline: 20px;
}

.study-group__title {
  font-size: 16px;
  font-weight: 600;
  line-height: 1.4;
  color: var(--ink);
}

.is-page > .study-group__head {
  height: 60px;
}

.is-page .study-group__title {
  font-size: 18px;
}

@media (max-width: 640px) {
  .study-group {
    overflow: visible;
    border: 0;
    border-radius: 0;
    background: none;
  }

  .study-group > .study-group__head {
    height: auto;
    min-height: 21px;
    padding: 0 4px 10px;
  }

  .study-group .study-group__title {
    font-size: 15px;
    color: var(--ink-muted);
  }

  .study-group__lines {
    overflow: hidden;
    border-radius: 16px;
    background: var(--study-panel);
  }

  .study-group > .study-group__lines > :deep(* + *) {
    border-top: 1px solid var(--study-line);
  }
}
</style>
