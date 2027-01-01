<script setup lang="ts">
import { mdiClose, mdiCompassOutline } from '@mdi/js';

/** What leads whoever begins to the first steps. It is in the way of nothing, and goes away for good once they are done
 * or it is put away. */
const emit = defineEmits<{ start: []; away: [] }>();

const { t } = useI18n();
</script>

<template>
  <section class="nd-study-box first-box" :aria-label="t('study.firstSteps.title')" data-testid="study-first-box">
    <UiBaseIcon :path="mdiCompassOutline" w="w-7" h="h-7" :size="28" class="first-box__icon" />
    <div class="first-box__says">
      <h2>{{ t('study.firstSteps.title') }}</h2>
      <p>{{ t('study.firstSteps.about') }}</p>
    </div>
    <button type="button" class="nd-btn nd-study-btn first-box__start" data-testid="study-first-start" @click="emit('start')">{{ t('study.firstSteps.start') }}</button>
    <button type="button" class="nd-study-icon first-box__away" :aria-label="t('study.firstSteps.putAway')" :title="t('study.firstSteps.putAway')" data-testid="study-first-away" @click="emit('away')">
      <UiBaseIcon :path="mdiClose" w="w-5" h="h-5" :size="20" />
    </button>
  </section>
</template>

<style scoped>
/* One more of the panels of the page. Its button is a plain one: the one of colour is to study. */
.first-box {
  position: relative;
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 16px 64px 16px 24px;
}

.first-box__icon {
  flex-shrink: 0;
  color: var(--ink);
}

.first-box__says {
  min-width: 0;
  flex: 1;
}

.first-box__says h2 {
  font-size: 16px;
  font-weight: 600;
  line-height: 1.4;
}

.first-box__says p {
  font-size: 14px;
  line-height: 20px;
  color: var(--ink-muted);
  text-wrap: pretty;
}

.first-box__start {
  flex-shrink: 0;
}

.first-box__away {
  position: absolute;
  top: 50%;
  right: 16px;
  transform: translateY(-50%);
}

@media (max-width: 640px) {
  .first-box {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    padding: 20px;
  }

  .first-box__says h2 {
    padding-inline-end: 32px;
    font-size: 17px;
  }

  .first-box__start {
    grid-column: 1 / -1;
  }

  .first-box__away {
    top: 8px;
    right: 8px;
    transform: none;
  }
}
</style>
