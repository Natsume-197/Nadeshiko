<script setup lang="ts">
/** Something long going on: how much of it is done, when that is known. The page says what it is. */
const props = defineProps<{ label: string; share: number | null; about?: string }>();
const { formatPercent } = useFormat();
const percent = computed(() => (props.share === null ? null : Math.floor(props.share * 100) / 100));
</script>

<template>
  <div class="import-wait">
    <progress class="nd-progress import-wait__bar" :value="percent ?? undefined" max="1" :aria-label="label" data-testid="study-import-progress" />
    <p>
      <b v-if="percent !== null" aria-hidden="true">{{ formatPercent(percent) }}</b>
      {{ about }}
    </p>
    <slot />
  </div>
</template>

<style scoped>
.import-wait {
  display: grid;
  justify-items: start;
  gap: 12px;
  padding: 4px 20px 20px;
}

.import-wait__bar {
  width: 100%;
}

/* Nobody knows how much is left: a piece of the bar goes from one end to the other. */
.import-wait__bar:indeterminate {
  background: linear-gradient(90deg, transparent 35%, var(--study-due) 50%, transparent 65%) var(--study-track);
  background-size: 200% 100%;
  animation: import-wait 1.6s linear infinite;
}

@keyframes import-wait {
  from {
    background-position: 150% 0;
  }
  to {
    background-position: -50% 0;
  }
}

@media (prefers-reduced-motion: reduce) {
  .import-wait__bar:indeterminate {
    animation-duration: 6s;
  }
}

.import-wait > p {
  max-width: 70ch;
  min-height: 21px;
  font-size: 14px;
  line-height: 1.55;
  color: var(--ink-muted);
}

.import-wait b {
  margin-inline-end: 6px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: var(--ink);
}

@media (max-width: 640px) {
  .import-wait {
    padding-inline: 16px;
  }
}
</style>
