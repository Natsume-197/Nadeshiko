<script setup lang="ts">
import type { StudyRating } from '@brigadasos/nadeshiko-shared/study';
import type { CardDrag, DragSide } from '~/utils/cardDrag';
import { deckPictures, deckSide, deckSound, type FramedCard, isDeckCard, unfinishedCards } from '~/utils/ankiDeck';
import CardFrame from '../CardFrame.vue';
import CardStage from '../CardStage.vue';

/** A card on the table as Anki draws it: one of a deck of theirs there, or one that came from it in a file. */
const props = defineProps<{
  card: FramedCard;
  /** Another kind of card is on the table, and this one only has its frame ready. */
  idle?: boolean;
  revealed: boolean;
  label: string;
  next: readonly FramedCard[];
  /** Whose deck it is: what they choose inside their cards stays on this device for them. */
  reader: number;
  /** The keys of the review. */
  keys?: readonly string[];
  /** What dragging it aside answers. Without it, nothing. */
  drag?: CardDrag;
  /** How big all of it is. */
  zoom?: number;
  /** It is only there to be seen: the keyboard stays where it is, and nothing waits for an answer. */
  looking?: boolean;
}>();
const emit = defineEmits<{ reveal: []; play: [url: string]; answer: [rating: StudyRating]; leave: [] }>();

const { t } = useI18n();
const dark = useIsDark();
const frame = ref<InstanceType<typeof CardFrame> | null>(null);
const dragged = ref<'left' | 'right' | null>(null);
const drawn = ref(false);
/** How many times a frame has come up. Each one needs the focus again, and one a day has another address. */
const ups = ref(0);
const trouble = ref<'slow' | 'broken' | 'stopped' | null>(null);
/** Another one is another frame. */
const attempt = ref(0);

const side = computed(() => {
  const drawn = deckSide(props.card, props.revealed);
  // One that is only looked at is seen from its beginning, and not from where the answer begins.
  return props.looking ? { ...drawn, back: false } : drawn;
});
/** Another folder is another page in the frame, which would bring them again. */
const ahead = computed(() => [
  ...new Set(props.next.filter(({ folder }) => folder === props.card.folder).flatMap(deckPictures)),
]);

/** Code that a card leaves for later has this long to stop the page. */
const SAFE_AFTER_MS = 1_000;
const unfinished = unfinishedCards(props.reader);
/** The one that may stop the page. */
let begun: string | null = null;
let safe: ReturnType<typeof setTimeout> | undefined;
/** Before a side is drawn: if it stops the page, nothing after this runs. */
function begin() {
  clearTimeout(safe);
  if (props.idle || trouble.value === 'stopped') return;
  begun = props.card.key;
  unfinished.add(begun);
}
function finish() {
  clearTimeout(safe);
  if (begun) unfinished.drop(begun);
  begun = null;
}
/** They leave the page, or look at something else: a phone may close it without another word. */
const look = () => finish();
onMounted(() => document.addEventListener('visibilitychange', look));
onBeforeUnmount(() => {
  document.removeEventListener('visibilitychange', look);
  finish();
});

function tryAgain() {
  attempt.value += 1;
  drawn.value = false;
  trouble.value = null;
  begin();
}
function shown() {
  if (props.idle) return;
  drawn.value = true;
  trouble.value = null;
  safe = setTimeout(finish, SAFE_AFTER_MS);
}
function play(from: 'q' | 'a', index: number) {
  const sound = deckSound(props.card, from, index);
  if (sound) emit('play', sound);
}

/** The card on the table, by another name each time it comes. */
const place = () => (props.idle ? null : `${props.card.key}:${props.card.schedule.reps}`);
watch(
  place,
  (now) => {
    dragged.value = null;
    finish();
    if (now === null) return;
    const isStopped = unfinished.has(props.card.key);
    // A card can leave the page in pieces, or it never came up: the next one gets a new one.
    if (trouble.value) tryAgain();
    if (isStopped) trouble.value = 'stopped';
    begin();
  },
  { flush: 'sync', immediate: true },
);
watch(() => props.revealed, begin, { flush: 'sync' });
watch(
  () => [place(), props.revealed, ups.value],
  () => {
    if (!props.idle && !props.looking) frame.value?.focus();
  },
  { flush: 'post' },
);

function answer(to: DragSide) {
  const given = props.drag?.[to];
  if (given) emit('answer', given.rating);
}
</script>

<template>
  <CardStage v-show="!idle" :drawn="drawn || trouble === 'stopped'" :side="dragged" :drag="drag" data-testid="anki-deck-card">
    <CardFrame
      v-if="trouble !== 'stopped'"
      ref="frame"
      :key="attempt"
      :src="`${card.folder}card.html`"
      :side="side"
      :dark="dark"
      :storage-key="`nd-anki-card:${reader}`"
      :label="label"
      :ahead="ahead"
      :keys="keys"
      :drag="drag"
      :zoom="zoom"
      :idle="idle"
      @ready="ups += 1"
      @shown="shown"
      @failed="(reason) => (trouble = reason)"
      @tap="!revealed && emit('reveal')"
      @play="play"
      @key="(pressed) => frame?.press(pressed)"
      @swipe="(to) => (dragged = to)"
      @answer="answer"
    />
  </CardStage>
  <p v-if="trouble && !idle" class="review__notice" role="status" data-testid="anki-deck-trouble">
    {{ t(`ankiDeck.review.${trouble}`) }}
    <button type="button" class="review__tool" @click="tryAgain">
      {{ t(trouble === 'stopped' ? 'ankiDeck.review.anyway' : 'study.review.retry') }}
    </button>
    <button v-if="!looking" type="button" class="review__tool" data-testid="anki-deck-leave" @click="emit('leave')">{{ t(isDeckCard(card) ? 'ankiDeck.review.leave' : 'ankiDeck.review.skip') }}</button>
  </p>
</template>
