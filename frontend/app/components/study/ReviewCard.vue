<script setup lang="ts">
import { useMutationObserver } from '@vueuse/core';
import { RATING_FAILED, RATING_KNEW, type StudyRating } from '@brigadasos/nadeshiko-shared/study';
import { useMotionPreference } from '~/composables/useMotionPreference';
import type { CardDrag } from '~/utils/cardDrag';
import { isAside } from '~/utils/reviewAside';
import { type CardLook, OPEN_LOOK, type StudyCard } from '~/utils/study';

/** The card on the table: swipe it to see the answer and to give one, or use the buttons and the keyboard. A tap does nothing. */
const props = defineProps<{
  card: StudyCard;
  revealed: boolean;
  look: CardLook;
  playing: boolean;
  /** The front has something to hear. */
  heard?: boolean;
  /** What dragging it aside answers. Without it, nothing. */
  drag?: CardDrag;
  /** "Card 3 of 24", what a screen reader hears when it changes. */
  label: string;
}>();
const emit = defineEmits<{
  reveal: [];
  play: [];
  /** The word's recording starts, so the scene has to stop. */
  wordPlay: [];
  answer: [rating: StudyRating];
  search: [query: string];
}>();

const face = ref<HTMLElement | null>(null);
/** It is done on the card itself, by writing or choosing, and that shows the answer. */
const isExercise = computed(() => props.card.kanji?.skill === 'writing' || Boolean(props.card.kanji?.kana));

const {
  dragging,
  onPointerdown,
  onPointermove,
  onPointerup,
  onPointercancel,
  onDragstart,
  onClickCapture,
} = useCardSwipe({
  enabled: (withMouse) =>
    (props.revealed || !isExercise.value) && Boolean(withMouse ? props.drag?.mouse : props.drag?.touch),
  onAnswer(to) {
    // On the front, either side shows the answer.
    if (!props.revealed) return emit('reveal');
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
</script>

<template>
  <!-- biome-ignore lint/a11y/useKeyWithClickEvents: it only stops the click that comes after a drag -->
  <article
    ref="face"
    class="review-card"
    :class="{ 'is-dragging': dragging }"
    tabindex="-1"
    :aria-label="label"
    data-testid="study-card"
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
  </article>
</template>

<style scoped>
/* It takes all the room there is, as the ones in a frame do: what is under it is always as far from it. */
.review-card {
  position: relative;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  min-height: 88px;
  flex: 1 1 auto;
  overflow: hidden auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
  border: 1px solid var(--line);
  border-radius: 14px;
  background: var(--surface);
  box-shadow: var(--shadow-card);
  outline: none;
  touch-action: pan-y;
  scroll-padding-block: 10px;
}

.review-card.is-dragging {
  user-select: none;
}
</style>
