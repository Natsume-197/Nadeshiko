<script setup lang="ts">
import { PITCH_DOT_RADIUS, PITCH_TEXT_Y, pitchDrawing } from '~/utils/pitchGraph';
import type { PitchMora } from '~/utils/wordCard';

/**
 * One pitch accent drawn as a line graph: each mora a dot, high or low, joined by lines, its kana above it, and a
 * hollow dot after the word for the particle that follows (high after a flat word, low after any other). Coloured
 * by accent type, the usual convention: flat (heiban) blue, head-high (atamadaka) red, middle (nakadaka) orange,
 * tail (odaka) green. Shared by the word card and the dictionary entry above a word search.
 */
const props = withDefaults(
  defineProps<{
    morae: PitchMora[];
    downstep: number;
    /** Drawn size, 1 the card's; the drawing scales whole, kana included. */
    scale?: number;
  }>(),
  { scale: 1 },
);

const drawing = computed(() => pitchDrawing(props.morae, props.downstep));
</script>

<template>
  <svg
    class="pitch-graph"
    :class="`is-${drawing.kind}`"
    :width="drawing.width * scale"
    :height="drawing.height * scale"
    :viewBox="`0 0 ${drawing.width} ${drawing.height}`"
    role="img"
    :aria-label="drawing.label"
    data-testid="pitch-graph"
  >
    <title>{{ drawing.label }}</title>
    <path :d="drawing.path" class="pitch-graph__line" />
    <template v-for="(point, index) in drawing.points" :key="index">
      <circle :cx="point.x" :cy="point.y" :r="PITCH_DOT_RADIUS" :class="point.particle ? 'pitch-graph__particle' : 'pitch-graph__dot'" />
      <text v-if="!point.particle" :x="point.x" :y="PITCH_TEXT_Y" class="pitch-graph__kana" lang="ja">{{ point.text }}</text>
    </template>
  </svg>
</template>

<style scoped>
.pitch-graph {
  --pitch-color: rgb(96 165 250);
  display: block;
  overflow: visible;
}

.pitch-graph.is-atamadaka {
  --pitch-color: rgb(248 113 113);
}

.pitch-graph.is-nakadaka {
  --pitch-color: rgb(251 146 60);
}

.pitch-graph.is-odaka {
  --pitch-color: rgb(74 222 128);
}

.pitch-graph__line {
  fill: none;
  stroke: var(--pitch-color);
  stroke-width: 2;
  stroke-linejoin: round;
}

.pitch-graph__dot {
  fill: var(--pitch-color);
}

.pitch-graph__particle {
  fill: var(--surface);
  stroke: var(--pitch-color);
  stroke-width: 2;
}

.pitch-graph__kana {
  fill: var(--pitch-color);
  font-size: 14px;
  font-weight: 700;
  text-anchor: middle;
  dominant-baseline: middle;
}
</style>
