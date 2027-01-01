<script setup lang="ts">
import { mdiCheck } from '@mdi/js';

/** The cards that are left, inside a ring that closes as they are done. The small one, for a line of text, is only the
 * ring. */
defineProps<{
  /** None left shows as done. */
  left: number;
  /** How much is done, from 0 to 1. */
  share: number;
  label: string;
  small?: boolean;
}>();

/** What shows before the first card, so that the ring is never empty. */
const START = 0.01;

const { t } = useI18n();
const { formatNumber } = useFormat();
</script>

<template>
  <div class="day-ring" :class="{ 'is-small': small }" role="img" :aria-label="label">
    <svg viewBox="0 0 100 100" aria-hidden="true">
      <circle cx="50" cy="50" r="44" />
      <circle class="day-ring__done" cx="50" cy="50" r="44" pathLength="100" :stroke-dasharray="`${Math.min(1, Math.max(START, share)) * 100} 100`" />
    </svg>
    <template v-if="!small">
      <UiBaseIcon v-if="left === 0" :path="mdiCheck" w="w-8" h="h-8" :size="30" class="day-ring__check" />
      <p v-else aria-hidden="true"><b>{{ formatNumber(left) }}</b><small>{{ t('study.today.toDo') }}</small></p>
    </template>
  </div>
</template>

<style scoped>
.day-ring {
  display: grid;
  width: 96px;
  height: 96px;
  flex-shrink: 0;
  place-items: center;
}

.day-ring > * {
  grid-area: 1 / 1;
}

.day-ring svg {
  width: 100%;
  height: 100%;
  fill: none;
  stroke: var(--study-track);
  stroke-width: 6;
}

.day-ring .day-ring__done {
  stroke: var(--study-due);
  stroke-linecap: round;
  transform: rotate(-90deg);
  transform-origin: center;
  transition: stroke-dasharray 400ms ease;
}

.day-ring__check {
  color: var(--study-due);
}

.day-ring p {
  text-align: center;
}

.day-ring b {
  display: block;
  font-size: 22px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  line-height: 26px;
}

.day-ring small {
  display: block;
  font-size: 12px;
  line-height: 16px;
  color: var(--ink-muted);
}

@media (max-width: 640px) {
  .day-ring {
    width: 112px;
    height: 112px;
  }

  .day-ring b {
    font-size: 28px;
    line-height: 32px;
  }

  .day-ring small {
    font-size: 13px;
  }
}

@media (max-width: 350px) {
  .day-ring {
    width: 96px;
    height: 96px;
  }
}

.day-ring.is-small {
  width: 24px;
  height: 24px;
}

.day-ring.is-small svg {
  stroke-width: 12;
}
</style>
