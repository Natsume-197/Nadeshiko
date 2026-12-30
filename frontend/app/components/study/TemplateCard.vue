<script setup lang="ts">
import type { StudyRating } from '@brigadasos/nadeshiko-shared/study';
import type { CardDrag, DragSide } from '~/utils/cardDrag';
import type { CardTemplateId } from '#shared/utils/cardTemplates';
import { isAside } from '~/utils/reviewAside';
import { shownScene, type StudyCard, type StudyOptions } from '~/utils/study';
import { posthog } from '~/utils/posthogClient';
import CardStage from './CardStage.vue';

/** The card on the table when the reader studies with a community template. If it fails, the page shows ours. */
const props = defineProps<{
  template: CardTemplateId;
  card: StudyCard;
  /** Another kind of card is on the table, and this one only has its frame ready. */
  idle?: boolean;
  revealed: boolean;
  front: StudyOptions['front'];
  hideTranslation: boolean;
  dictionaries?: StudyOptions['dictionaries'];
  label: string;
  next: readonly StudyCard[];
  /** The keys of the review. */
  keys?: readonly string[];
  /** What dragging it aside answers. Without it, nothing. */
  drag?: CardDrag;
  /** How big all of it is. */
  zoom?: number;
}>();
const emit = defineEmits<{ reveal: []; play: [url: string]; answer: [rating: StudyRating] }>();
/** Whether ours goes in its place for this card. */
const ours = defineModel<boolean>('ours', { required: true });

/** Cards in a row it may fail before it is left alone for the rest of the session. */
const CHANCES = 2;

const dark = useIsDark();
const frame = ref<{ focus: () => void; press: (pressed: KeyboardEventInit) => void } | null>(null);
const side = ref<'left' | 'right' | null>(null);
const drawn = ref(false);
const up = ref(false);
const failures = ref(0);

function fail(reason: string) {
  if (ours.value) return;
  ours.value = true;
  failures.value += 1;
  posthog.capture('study_template_failed', { template: props.template, reason });
}
function shown() {
  if (props.idle) return;
  drawn.value = true;
  if (!ours.value) failures.value = 0;
}

const ahead = computed(() => props.next.flatMap((card) => shownScene(card)?.picture ?? []));

// The next card gets another try, unless the frame is still not there: waiting again would not help.
watch(
  () => [props.card.key, props.card.schedule.reps],
  () => {
    side.value = null;
    ours.value = !up.value || failures.value >= CHANCES;
  },
);
watch(
  () => [props.card.key, props.card.schedule.reps, props.idle, props.revealed, up.value],
  () => {
    if (!ours.value && !props.idle && !isAside(document.activeElement)) frame.value?.focus();
  },
  { flush: 'post' },
);

function answer(to: DragSide) {
  const given = props.drag?.[to];
  if (given) emit('answer', given.rating);
}
</script>

<template>
  <CardStage v-show="!ours && !idle" :drawn="drawn" :side="side" :drag="drag" data-testid="study-template-card">
    <StudyTemplateFrame
      ref="frame"
      :template="template"
      :card="card"
      :idle="idle"
      :revealed="revealed"
      :front="front"
      :hide-translation="hideTranslation"
      :dictionaries="dictionaries"
      :dark="dark"
      :label="label"
      :ahead="ahead"
      :keys="keys"
      :drag="drag"
      :zoom="zoom"
      @ready="up = true"
      @shown="shown"
      @failed="fail"
      @tap="!revealed && emit('reveal')"
      @play="(url) => emit('play', url)"
      @key="(pressed) => frame?.press(pressed)"
      @swipe="(to) => (side = to)"
      @answer="answer"
    />
  </CardStage>
</template>
