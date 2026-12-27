<script setup lang="ts">
/** What a chart adds up to. */
defineProps<{ facts: ReadonlyArray<{ name: string; value: string }> }>();
</script>

<template>
  <dl class="facts">
    <div v-for="{ name, value } in facts" :key="name">
      <dt>{{ name }}</dt>
      <dd>{{ value }}</dd>
    </div>
  </dl>
</template>

<style scoped>
.facts {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 22px;
  margin-top: 12px;
}

.facts dt {
  font-size: 12px;
  line-height: 16px;
  color: var(--ink-muted);
}

.facts dd {
  font-size: 14px;
  font-weight: 600;
  line-height: 20px;
  font-variant-numeric: tabular-nums;
}

@media (max-width: 640px) {
  .facts {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px 16px;
    margin-top: 14px;
  }
}
</style>
