<script setup lang="ts">
/** A line of a group: what it is and, at its end, what there is now or how it is changed. What goes under its name, or
 * across the whole line, has a slot of its own. */
defineProps<{ name: string; about?: string }>();
</script>

<template>
  <div class="study-line">
    <div class="study-line__row">
      <div class="study-line__name">
        {{ name }}
        <small v-if="about">{{ about }}</small>
        <slot name="note" />
      </div>
      <slot />
    </div>
    <slot name="under" />
  </div>
</template>

<style scoped>
.study-line {
  padding: 10px 20px;
  border-top: 1px solid var(--study-line);
}

.study-line__row {
  display: flex;
  min-height: 39px;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}

.study-line__name {
  min-width: 0;
  font-size: 15px;
  font-weight: 600;
  line-height: 1.45;
  color: var(--ink);
}

.study-line__name :deep(small) {
  display: block;
  font-size: 13px;
  font-weight: 400;
  color: var(--ink-muted);
}

@media (max-width: 640px) {
  .study-line {
    padding-inline: 16px;
    border-top: 0;
  }

  .study-line__row {
    min-height: 38px;
    gap: 12px;
  }

  /* What there is now takes what it needs, and leaves its name a good part of the line. */
  .study-line__name {
    min-width: 36%;
    flex: 1 1 0;
    font-size: 15.5px;
    font-weight: 500;
  }

  .study-line__row :deep(.nd-study-select) {
    height: auto;
    min-height: 38px;
    line-height: 1.35;
  }

  .study-line__row :deep(.nd-study-select > span) {
    text-align: end;
    white-space: normal;
  }
}
</style>
