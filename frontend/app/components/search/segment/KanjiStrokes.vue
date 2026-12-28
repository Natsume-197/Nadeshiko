<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { mdiChevronLeft, mdiChevronRight, mdiReplay } from '@mdi/js';

/**
 * A kanji's stroke order (KanjiVG paths, 109×109 view box): every stroke drawn faintly, then inked one at a time in
 * writing order with its number, and a replay button (plus step-by-step controls on practice-sheet grids). Fills its
 * parent, which sets the size: the word card's kanji view draws it small, the kanji's own page large.
 */
const props = defineProps<{
  kanji: string;
  strokes: string[];
  /** Where each stroke's number goes, `[x, y]`; empty for none. */
  numbers: Array<[number, number]>;
  /** Draw it on a practice-sheet grid (田字格): a frame with a dashed cross, as a learner writes kanji. */
  grid?: boolean;
  /** 1-based stroke indices to highlight as mistakes when comparing against a learner's writing. */
  mistakes?: readonly number[];
}>();

/** Bumped by the replay button: a new key remounts the strokes and restarts the animation. */
const drawing = ref(0);
/** When non-null (1..strokes.length), pauses full playback and highlights stroke `step` interactively. */
const step = ref<number | null>(null);

watch(
  () => [props.kanji, props.strokes.length],
  () => {
    step.value = null;
  },
);

/** Seconds between strokes: half a second each, but a 29-stroke kanji still finishes in about six. */
const strokeStep = computed(() => Math.min(0.5, 6 / Math.max(props.strokes.length, 1)));
const mistakeSet = computed(() => new Set(props.mistakes ?? []));
const showStepper = computed(() => Boolean(props.grid && props.strokes.length > 1));

function prevStep() {
  if (!props.strokes.length) return;
  step.value = step.value === null ? Math.max(1, props.strokes.length - 1) : Math.max(1, step.value - 1);
}
function nextStep() {
  if (!props.strokes.length) return;
  step.value = step.value === null ? 1 : Math.min(props.strokes.length, step.value + 1);
}
function replay() {
  step.value = null;
  drawing.value += 1;
}
function strokeState(index: number) {
  if (step.value === null) return null;
  if (index < step.value - 1) return 'done';
  if (index === step.value - 1) return 'current';
  return 'hidden';
}
</script>

<template>
  <div class="kanji-strokes">
    <svg :key="drawing" viewBox="0 0 109 109" role="img" :style="{ '--step': `${strokeStep}s` }">
      <title>{{ $t('tokenTooltip.kanjiStrokeOrder', { kanji }) }}</title>
      <g v-if="grid" class="kanji-strokes__grid" aria-hidden="true">
        <line x1="54.5" y1="2" x2="54.5" y2="107" />
        <line x1="2" y1="54.5" x2="107" y2="54.5" />
      </g>
      <g class="kanji-strokes__ghost">
        <path v-for="(d, i) in strokes" :key="`g${i}`" :d="d" />
      </g>
      <g class="kanji-strokes__ink">
        <path
          v-for="(d, i) in strokes"
          :key="`i${i}-${step === i + 1 ? step : 'p'}`"
          :d="d"
          pathLength="1"
          :class="{
            'is-mistake': mistakeSet.has(i + 1),
            'is-done': strokeState(i) === 'done',
            'is-current': strokeState(i) === 'current',
            'is-hidden': strokeState(i) === 'hidden',
          }"
          :style="{ '--i': step === null ? i : 0 }"
        />
      </g>
      <g class="kanji-strokes__numbers" aria-hidden="true">
        <text
          v-for="([x, y], i) in numbers"
          :key="`n${i}`"
          :x="x"
          :y="y"
          :class="{
            'is-mistake': mistakeSet.has(i + 1),
            'is-done': strokeState(i) === 'done',
            'is-current': strokeState(i) === 'current',
            'is-hidden': strokeState(i) === 'hidden',
          }"
          :style="{ '--i': step === null ? i : 0 }"
        >{{ i + 1 }}</text>
      </g>
    </svg>
    <div class="kanji-strokes__controls">
      <button
        v-if="showStepper"
        type="button"
        class="kanji-strokes__btn"
        data-testid="kanji-stroke-prev"
        :disabled="step === 1"
        :aria-label="$t('tokenTooltip.kanjiPrevStroke')"
        :title="$t('tokenTooltip.kanjiPrevStroke')"
        @click="prevStep"
      >
        <UiBaseIcon :path="mdiChevronLeft" :size="14" />
      </button>
      <span v-if="showStepper && step !== null" class="kanji-strokes__step" data-testid="kanji-stroke-step">
        {{ step }}/{{ strokes.length }}
      </span>
      <button
        v-if="showStepper"
        type="button"
        class="kanji-strokes__btn"
        data-testid="kanji-stroke-next"
        :disabled="step === strokes.length"
        :aria-label="$t('tokenTooltip.kanjiNextStroke')"
        :title="$t('tokenTooltip.kanjiNextStroke')"
        @click="nextStep"
      >
        <UiBaseIcon :path="mdiChevronRight" :size="14" />
      </button>
      <button
        type="button"
        class="kanji-strokes__btn"
        data-testid="kanji-replay"
        :aria-label="$t('tokenTooltip.kanjiReplay')"
        :title="$t('tokenTooltip.kanjiReplay')"
        @click="replay"
      >
        <UiBaseIcon :path="mdiReplay" :size="14" />
      </button>
    </div>
  </div>
</template>

<style scoped>
.kanji-strokes {
  position: relative;
  width: 100%;
  height: 100%;
}

.kanji-strokes svg {
  width: 100%;
  height: 100%;
}

.kanji-strokes path {
  fill: none;
  stroke-width: 3.5;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.kanji-strokes__grid line {
  /* Mixed from the ink, not --line: the light theme's --line is near white and the guides vanished. */
  stroke: color-mix(in srgb, var(--ink) 16%, transparent);
  stroke-width: 0.6;
  stroke-dasharray: 2 2.5;
}

.kanji-strokes__ghost path {
  /* The strokes still to be written: visible in both themes while the animation runs. */
  stroke: color-mix(in srgb, var(--ink) 20%, transparent);
}

.kanji-strokes__ink path {
  stroke: var(--ink);
  stroke-dasharray: 1 2;
  stroke-dashoffset: 1;
  animation: kanji-strokes-draw calc(var(--step) * 0.9) ease-out forwards;
  animation-delay: calc(var(--i) * var(--step));
}

.kanji-strokes__ink path.is-done {
  animation: none;
  stroke-dashoffset: 0;
}

.kanji-strokes__ink path.is-current {
  stroke: var(--accent);
  animation-delay: 0s;
}

.kanji-strokes__ink path.is-hidden {
  display: none;
}

.kanji-strokes__ink path.is-mistake {
  stroke: var(--danger);
}

@keyframes kanji-strokes-draw {
  to {
    stroke-dashoffset: 0;
  }
}

.kanji-strokes__numbers text {
  font-size: 8px;
  fill: var(--ink-faint);
  opacity: 0;
  animation: kanji-strokes-number 0.2s ease-out forwards;
  animation-delay: calc(var(--i) * var(--step));
}

.kanji-strokes__numbers text.is-done {
  animation: none;
  opacity: 1;
}

.kanji-strokes__numbers text.is-current {
  fill: var(--accent);
  font-weight: 700;
  animation: none;
  opacity: 1;
}

.kanji-strokes__numbers text.is-hidden {
  display: none;
}

.kanji-strokes__numbers text.is-mistake {
  fill: var(--danger);
  font-weight: 700;
}

@keyframes kanji-strokes-number {
  to {
    opacity: 1;
  }
}

@media (prefers-reduced-motion: reduce) {
  .kanji-strokes__ink path {
    animation: none;
    stroke-dashoffset: 0;
  }

  .kanji-strokes__numbers text {
    animation: none;
    opacity: 1;
  }
}

.kanji-strokes__controls {
  position: absolute;
  right: 3px;
  bottom: 3px;
  display: inline-flex;
  align-items: center;
  gap: 1px;
  padding: 1px;
  border-radius: 7px;
  background: color-mix(in srgb, var(--surface) 78%, transparent);
}

.kanji-strokes__step {
  padding: 0 3px;
  font-size: 10px;
  font-variant-numeric: tabular-nums;
  color: var(--ink-muted);
}

.kanji-strokes__btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  border-radius: 6px;
  color: var(--ink-faint);
  background: transparent;
  transition:
    background-color 0.12s ease,
    color 0.12s ease;
}

.kanji-strokes__btn:disabled {
  opacity: 0.35;
  cursor: default;
}

.kanji-strokes__btn:focus-visible {
  outline: 2px solid var(--input-focus-ring);
  outline-offset: 2px;
}

.kanji-strokes__btn:hover:not(:disabled) {
  background: var(--surface-lift);
  color: var(--ink);
}
</style>
