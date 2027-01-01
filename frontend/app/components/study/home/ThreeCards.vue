<script setup lang="ts" generic="Step extends string">
import { mdiArrowRight } from '@mdi/js';

/** Something told in three cards that follow one another, each one with its texts. What a card draws comes in its slot, and
 * says nothing that the texts do not. */
defineProps<{
  steps: readonly Step[];
  /** The start of the names of its texts. */
  texts: string;
  /** Where they do not fit side by side, the one that is told now. */
  only?: number;
}>();
defineSlots<{ default(props: { step: Step }): unknown }>();

const { t } = useI18n();
</script>

<template>
  <ol class="how" :class="{ 'is-one': only !== undefined }" :aria-live="only === undefined ? undefined : 'polite'">
    <template v-for="(step, i) in steps" :key="step">
    <li v-if="only === undefined || only === i" class="how__step" :style="{ '--turn': only === undefined ? i : 0 }">
      <UiBaseIcon v-if="i > 0 && only === undefined" :path="mdiArrowRight" w="w-6" h="h-6" :size="24" class="how__arrow" />
      <div class="how__card" aria-hidden="true"><slot :step="step" /></div>
      <div class="how__says">
        <h3>{{ i + 1 }}. {{ t(`${texts}_${step}`) }}</h3>
        <p>{{ t(`${texts}_${step}_about`) }}</p>
      </div>
    </li>
    </template>
  </ol>
</template>

<style scoped>
.how {
  /* All that the title and the texts leave. */
  --tall: clamp(220px, 100dvh - 420px, 440px);
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 64px;
}

.how__step {
  position: relative;
  min-width: 0;
  /* One after another, as they go. */
  opacity: 0;
  animation: how-in 0.35s ease-out calc(var(--turn) * 0.45s) forwards;
}

@keyframes how-in {
  from {
    opacity: 0;
    transform: translateX(-8px);
  }

  to {
    opacity: 1;
  }
}

@media (prefers-reduced-motion: reduce) {
  .how__step {
    animation: none;
    opacity: 1;
  }
}

.how__arrow {
  position: absolute;
  top: calc(var(--tall) / 2 - 12px);
  left: -44px;
  color: var(--ink-muted);
}

/* The three are alike, and nothing in them has a box of its own. What they draw grows with them. */
.how__card {
  display: flex;
  overflow: hidden;
  height: var(--tall);
  flex-direction: column;
  border-radius: 18px;
  background: var(--surface);
  box-shadow: 0 6px 18px rgb(0 0 0 / 18%);
  text-align: center;
  container-type: size;
}

.how__says {
  margin-top: 20px;
  text-align: center;
  text-wrap: balance;
}

.how__says h3 {
  font-size: 18px;
  font-weight: 600;
  line-height: 26px;
}

.how__says p {
  margin-top: 4px;
  font-size: 15px;
  line-height: 22px;
  color: var(--ink-muted);
}

/* A card of two halves. */
:slotted(.how__half) {
  display: grid;
  flex: 1;
  place-content: center;
  margin-inline: 20px;
}

:slotted(.how__half + .how__half) {
  border-top: 1px solid var(--line);
}

:slotted(.how__half b) {
  font-size: clamp(19px, 10cqh, 40px);
  font-weight: 600;
  line-height: 1.35;
}

:slotted(.how__half small) {
  font-size: clamp(13px, 5cqh, 18px);
  line-height: 1.4;
  color: var(--ink-muted);
}

:slotted(.how__half .is-good) {
  color: var(--study-due);
}

:slotted(.how__half .is-bad) {
  color: var(--study-learn);
}

/* On a phone they go down the page, each one with its text beside it. */
@media (max-width: 640px) {
  .how:not(.is-one) {
    --tall: clamp(104px, 17dvh, 140px);
    grid-template-columns: minmax(0, 1fr);
    gap: 48px;
  }

  .how:not(.is-one) .how__step {
    display: flex;
    align-items: center;
    gap: 24px;
  }

  .how:not(.is-one) .how__card {
    width: 124px;
    flex-shrink: 0;
  }

  .how__arrow {
    top: -36px;
    left: 50px;
    transform: rotate(90deg);
  }

  .how:not(.is-one) .how__says {
    margin: 0;
    text-align: start;
    text-wrap: pretty;
  }

  .how:not(.is-one) h3 {
    font-size: 17px;
    line-height: 24px;
  }

  .how:not(.is-one) p {
    font-size: 15px;
    line-height: 21px;
  }
}

/* With the bars of the browser, most of them are as low as this. */
@media (max-width: 640px) and (max-height: 740px) {
  .how:not(.is-one) {
    --tall: 104px;
    gap: 36px;
  }

  .how__arrow {
    top: -30px;
  }
}

.how.is-one {
  --tall: clamp(200px, 100dvh - 360px, 400px);
  grid-template-columns: minmax(0, 1fr);
}

/* As much for all, so that nothing moves from one to the next. */
.is-one .how__says {
  min-height: 78px;
}

.is-one .how__says h3 {
  font-size: 20px;
  line-height: 28px;
}

.is-one .how__says p {
  font-size: 16px;
  line-height: 23px;
}
</style>
