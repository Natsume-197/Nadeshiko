<script setup lang="ts">
/** Words anyone who watches anime has heard, all over the window behind the greeting. Near the middle, where the greeting has its text, they fade until they are only a trace, so
 * they never get in the way of reading and leave no empty block either. Each word: where it is across and down the
 * window, and how big. */
const WORDS = [
  { word: 'ありがとう', x: 4, y: 10, size: 28 },
  { word: '夢', x: 17, y: 22, size: 64 },
  { word: '大丈夫', x: 6, y: 36, size: 34 },
  { word: 'すごい', x: 20, y: 48, size: 22 },
  { word: '頑張って', x: 3, y: 60, size: 26 },
  { word: '先生', x: 16, y: 74, size: 30 },
  { word: 'なるほど', x: 4, y: 88, size: 22 },
  { word: 'やばい', x: 24, y: 92, size: 24 },
  { word: '元気', x: 30, y: 6, size: 26 },
  { word: '本当', x: 34, y: 30, size: 30 },
  { word: '一緒', x: 31, y: 66, size: 28 },
  { word: '空', x: 46, y: 90, size: 40 },
  { word: '心', x: 50, y: 4, size: 36 },
  { word: '約束', x: 62, y: 28, size: 30 },
  { word: 'ごめん', x: 64, y: 64, size: 24 },
  { word: '待って', x: 60, y: 92, size: 24 },
  { word: '友達', x: 76, y: 8, size: 32 },
  { word: '桜', x: 88, y: 20, size: 68 },
  { word: 'かわいい', x: 78, y: 36, size: 26 },
  { word: '好き', x: 92, y: 48, size: 38 },
  { word: '猫', x: 80, y: 58, size: 58 },
  { word: 'いただきます', x: 86, y: 72, size: 22 },
  { word: '行くぞ', x: 76, y: 86, size: 26 },
  { word: 'おはよう', x: 92, y: 92, size: 22 },
] as const;
</script>

<template>
  <span class="words" aria-hidden="true">
    <span
      v-for="({ word, x, y, size }, n) in WORDS"
      :key="word"
      lang="ja"
      class="welcome-word"
      :style="{ insetInlineStart: `${x}%`, top: `${y}%`, fontSize: `${size}px`, '--x': `${-x}%`, '--n': n }"
      >{{ word }}</span
    >
  </span>
</template>

<style scoped>
/* Behind the page, going up and down slowly, each at its own time; full at the sides of the window, fading towards
 * the middle where the text is. */
.words {
  position: fixed;
  inset: 0;
  z-index: 0;
  overflow: hidden;
  pointer-events: none;
  mask-image: linear-gradient(
    to right,
    #000 calc(50% - 640px),
    rgb(0 0 0 / 0.08) calc(50% - 400px),
    rgb(0 0 0 / 0.08) calc(50% + 400px),
    #000 calc(50% + 640px)
  );
  /* Not `both`: held at its end, it would keep the words from fading as they leave. */
  animation: show 600ms ease-out backwards;
}
.words span {
  position: absolute;
  /* Across the window from the very start to the very end, never past it. */
  translate: var(--x) 0;
  color: light-dark(var(--ink), #fff);
  font-weight: 700;
  white-space: nowrap;
  opacity: 0.3;
  animation: float 9s ease-in-out infinite;
  animation-delay: calc(var(--n) * -0.9s);
}
@keyframes show {
  from {
    opacity: 0;
  }
}
@keyframes float {
  50% {
    transform: translateY(-10px) rotate(-2deg);
  }
}
@media (max-width: 640px) {
  /* On a phone, smaller. */
  .words span {
    scale: 0.75;
  }
}
</style>

<style>
/* The middle tier keeps colours moving, not things: the words stop. */
:root[data-motion='reduced'] .welcome-word {
  animation: none;
}
</style>
