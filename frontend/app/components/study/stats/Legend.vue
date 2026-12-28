<script setup lang="ts">
/** What each colour of a chart is for, with how much there is of it. */
const props = defineProps<{
  items: ReadonlyArray<{ name: string; colour: string; value: string }>;
  /** Room for so many figures, so that nothing moves while the values change. */
  figures?: number;
}>();
/** Whether four names with that room go in two lines, two in each. A letter of Japanese or Chinese is as wide as two. */
const isLong = computed(() => {
  const names = props.items.map(({ name }) => name.replace(/[\u3000-\u9fff]/g, '  ')).join('');
  return !!props.figures && names.length + props.figures * props.items.length > 43;
});
</script>

<template>
  <ul class="legend" :class="{ 'has-figures': figures, 'in-two': isLong }">
    <li v-for="{ name, colour, value } in items" :key="name">
      <i :style="{ background: colour }" />{{ name }}
      <b v-if="value || figures" :style="{ minWidth: `${figures ?? 0}ch` }">{{ value }}</b>
    </li>
  </ul>
</template>

<style scoped>
.legend {
  display: flex;
  flex-wrap: wrap;
  column-gap: 14px;
  margin-block: 8px -2px;
}

.legend.in-two {
  display: grid;
  grid-template-columns: repeat(2, max-content);
  column-gap: 32px;
}

.legend li {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  line-height: 22px;
  white-space: nowrap;
  color: var(--ink-muted);
}

.legend i {
  width: 8px;
  height: 8px;
  flex-shrink: 0;
  border-radius: 50%;
}

.legend b {
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: var(--ink);
}

@media (max-width: 640px) {
  .legend.has-figures {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    column-gap: 16px;
  }
}
</style>
