<script setup lang="ts">
import { useMutationObserver } from '@vueuse/core';
import { RATING_FAILED, RATING_KNEW, type StudyRating } from '@brigadasos/nadeshiko-shared/study';
import { useMotionPreference } from '~/composables/useMotionPreference';
import type { CardDrag } from '~/utils/cardDrag';
import { isAside } from '~/utils/reviewAside';
import { type CardLook, OPEN_LOOK, type StudyCard } from '~/utils/study';

/** The card on the table: tap it to see the answer, then swipe it, or use the buttons and the keyboard. */
const props = defineProps<{
  card: StudyCard;
  revealed: boolean;
  look: CardLook;
  playing: boolean;
  /** The front has something to hear. */
  heard?: boolean;
  /** The scene could not be loaded. */
  failed?: boolean;
  /** What dragging it aside answers. Without it, nothing. */
  drag?: CardDrag;
  /** "Card 3 of 24", what a screen reader hears when it changes. */
  label: string;
}>();
const emit = defineEmits<{
  reveal: [];
  play: [speed?: number];
  /** The word's recording starts, so the scene has to stop. */
  wordPlay: [];
  answer: [rating: StudyRating];
  search: [query: string];
}>();

const face = ref<HTMLElement | null>(null);

const {
  offset,
  dragging,
  side,
  onPointerdown,
  onPointermove,
  onPointerup,
  onPointercancel,
  onDragstart,
  onClickCapture,
} = useCardSwipe({
  enabled: (withMouse) => props.revealed && Boolean(withMouse ? props.drag?.mouse : props.drag?.touch),
  onAnswer(to) {
    const answer = props.drag?.[to];
    if (answer) emit('answer', answer.rating);
  },
});

// Focus goes with the card: a screen reader reads the new side, and Space never presses a button left behind.
watch(
  () => [props.card.key, props.card.schedule.reps, props.revealed],
  async () => {
    await nextTick();
    if (!isAside(document.activeElement)) face.value?.focus({ preventScroll: true });
    face.value?.scrollTo?.({ top: 0 });
  },
);
onMounted(() => {
  if (!isAside(document.activeElement)) face.value?.focus({ preventScroll: true });
});

const { scrollBehavior } = useMotionPreference();
const LOOKS = Object.keys(OPEN_LOOK) as Array<keyof CardLook>;
/** The setting that has just changed, until what it does is in sight: on a phone, next to the settings, there is less of the
 * card. The kanji take a while to come. */
let sought: keyof CardLook | null = null;
watch([() => props.card.key, ...LOOKS.map((one) => () => JSON.stringify(props.look[one]))], ([key, ...now], [last, ...before]) => {
  const changed = LOOKS.filter((_, i) => now[i] !== before[i]);
  sought = key === last && changed.length === 1 ? (changed[0] ?? null) : null;
});
useMutationObserver(
  face,
  () => {
    const part = sought && face.value?.querySelector(`[data-shows~="${sought}"]`);
    if (!part) return;
    sought = null;
    part.scrollIntoView?.({ behavior: scrollBehavior(), block: 'nearest' });
  },
  { childList: true, subtree: true },
);

/** With a picture in it, the front takes the room it needs. */
const isTall = computed(() => !!props.card.kanji || props.look.picture === 'front' || props.look.picture === 'covered');
/** Our own front is as tall as what it says. */
const isFit = computed(() => !props.card.kanji && !props.card.byEar);
</script>

<template>
  <!-- biome-ignore lint/a11y/useKeyWithClickEvents: a larger target for the "Show answer" button, which keyboards use -->
  <article
    ref="face"
    class="review-card"
    :class="{ 'is-dragging': dragging, 'is-front': !revealed, 'is-tall': isTall, 'is-fit': isFit }"
    :style="offset ? { transform: `translateX(${offset}px) rotate(${offset / 40}deg)` } : undefined"
    tabindex="-1"
    :aria-label="label"
    data-testid="study-card"
    @click="!revealed && card.kanji?.skill !== 'writing' && !card.kanji?.kana && emit('reveal')"
    @click.capture="onClickCapture"
    @pointerdown="onPointerdown"
    @pointermove="onPointermove"
    @pointerup="onPointerup"
    @pointercancel="onPointercancel"
    @dragstart="onDragstart"
  >
    <StudyKanaCard
      v-if="card.kanji?.kana && card.kanji.skill === 'recognition'"
      :key="`${card.key}:${card.schedule.reps}`"
      :exercise="card.kanji"
      :revealed="revealed"
      @reveal="emit('reveal')"
      @answer="(knew) => emit('answer', knew ? RATING_KNEW : RATING_FAILED)"
    />
    <StudyKanjiCard
      v-else-if="card.kanji"
      :key="`${card.key}:${card.schedule.reps}`"
      :exercise="card.kanji"
      :scene="card.scene"
      :revealed="revealed"
      :fresh="card.schedule.state === 'new'"
      :picture="look.picture"
      :playing="playing"
      @play="emit('play')"
      @reveal="emit('reveal')"
    />
    <StudyListeningFront
      v-else-if="card.byEar && !revealed"
      :playing="playing"
      :failed="failed"
      :has-scene="card.scene !== null"
      @play="(speed) => emit('play', speed)"
    />
    <StudyNadeshikoCard
      v-else
      :card="card"
      :revealed="revealed"
      :look="look"
      :playing="playing"
      :heard="heard"
      @play="emit('play')"
      @word-play="emit('wordPlay')"
      @search="(query) => emit('search', query)"
    />
    <StudyVerdict :side="side" :answer="side && drag?.[side]" />
  </article>
</template>

<style scoped>
.review-card {
  position: relative;
  min-height: 88px;
  overflow: hidden auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
  border: 1px solid var(--line);
  border-radius: 14px;
  background: var(--surface);
  box-shadow: var(--shadow-card);
  outline: none;
  touch-action: pan-y;
  transition: transform 0.18s ease-out;
  scroll-padding-block: 10px;
}

.review-card.is-front {
  display: grid;
  flex: 1;
  max-height: 560px;
  cursor: pointer;
}

.review-card.is-front.is-fit {
  flex: 0 1 auto;
  max-height: none;
}

.review-card.is-front.is-tall:not(.is-fit) {
  flex: 1 1 auto;
  max-height: none;
}

@media (min-width: 760px) {
  .review.is-compact .review-card.is-front:not(.is-tall, .is-fit) {
    max-height: 340px;
  }
}

.review-card.is-dragging {
  transition: none;
  user-select: none;
}

@media (prefers-reduced-motion: reduce) {
  .review-card {
    transition: none;
  }
}
</style>
