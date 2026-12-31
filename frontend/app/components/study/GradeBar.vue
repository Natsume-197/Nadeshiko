<script setup lang="ts">
import {
  type CardsLeft,
  RATING_FAILED,
  RATING_KNEW,
  type StudyRating,
  type StudySchedule,
} from '@brigadasos/nadeshiko-shared/study';
import { formatWait } from '~/utils/study';

/** The buttons under the card, as in Anki: "Show answer" with what is left above it, and then one per answer that says
 * when the card comes back. */
const props = defineProps<{
  left: CardsLeft;
  /** Which of those the card on the screen is. */
  kind: keyof CardsLeft | null;
  revealed: boolean;
  buttons: 2 | 4;
  previews: Record<StudyRating, StudySchedule> | null;
  now: number;
  /** The card is being put away: there is nothing to answer. */
  busy?: boolean;
  /** The time to answer is over: the only button goes on, with the word failed. */
  late?: boolean;
  compact?: boolean;
}>();
const emit = defineEmits<{ reveal: []; answer: [rating: StudyRating] }>();

/** The buttons change under the finger, so a second quick tap was meant for the ones that were there. */
const DOUBLE_TAP_MS = 300;
let changedAt = 0;
watch(
  () => props.revealed,
  () => {
    changedAt = Date.now();
  },
);
const isDoubleTap = () => Date.now() - changedAt < DOUBLE_TAP_MS;
const reveal = () => !isDoubleTap() && emit('reveal');
const answer = (rating: StudyRating) => !isDoubleTap() && emit('answer', rating);

const { t, locale } = useI18n();

const answers = computed(() => {
  const options: Array<{ rating: StudyRating; tone: 'bad' | 'plain' | 'good'; label: string }> =
    props.late
      ? [{ rating: RATING_FAILED, tone: 'bad', label: t('study.review.goOn') }]
      : props.buttons === 4
        ? [
            { rating: 1, tone: 'bad', label: t('study.review.again') },
            { rating: 2, tone: 'plain', label: t('study.review.hard') },
            { rating: 3, tone: 'good', label: t('study.review.good') },
            { rating: 4, tone: 'plain', label: t('study.review.easy') },
          ]
        : [
            { rating: RATING_FAILED, tone: 'bad', label: t('study.review.failed') },
            { rating: RATING_KNEW, tone: 'good', label: t('study.review.knew') },
          ];
  return options.map((option) => ({
    ...option,
    wait: [
      props.late ? t('study.review.tooLate') : '',
      props.previews ? formatWait(props.previews[option.rating], props.now, locale.value) : '',
    ]
      .filter(Boolean)
      .join(' · '),
  }));
});
</script>

<template>
  <div
    class="grade-bar"
    :class="{ 'is-revealed': revealed, 'has-four': revealed && buttons === 4 && !late, 'is-compact': compact }"
    data-testid="study-grade-bar"
  >
    <template v-if="!revealed">
      <p class="grade-bar__left" role="img" :aria-label="t('study.review.left', { ...left })" :title="t('study.review.left', { ...left })" data-testid="study-left">
        <span class="is-fresh" :class="{ 'is-now': kind === 'fresh' }">{{ left.fresh }}</span>
        +
        <span class="is-learning" :class="{ 'is-now': kind === 'learning' }">{{ left.learning }}</span>
        +
        <span class="is-reviews" :class="{ 'is-now': kind === 'reviews' }">{{ left.reviews }}</span>
      </p>
      <button type="button" class="grade-bar__button" data-testid="study-reveal" @click="reveal">
        {{ t('study.review.showAnswer') }}
      </button>
    </template>
    <template v-else>
      <button
        v-for="option in answers"
        :key="option.rating"
        type="button"
        class="grade-bar__button is-answer"
        :class="`is-${option.tone}`"
        :disabled="busy"
        :data-testid="`study-answer-${option.rating}`"
        @click="answer(option.rating)"
      >
        <span>{{ option.label }}</span>
        <span v-if="option.wait" class="grade-bar__wait">{{ option.wait }}</span>
      </button>
    </template>
  </div>
</template>

<style scoped>
.grade-bar {
  display: grid;
  grid-auto-columns: minmax(0, 1fr);
  align-content: end;
  /* What is left is as far from its button as from the card, which has the room of the shell over it. */
  gap: 12px 10px;
  /* The same with the answer: neither the card nor the buttons move. */
  min-height: 78px;
}

.grade-bar.is-revealed {
  grid-auto-flow: column;
}

.grade-bar.has-four {
  column-gap: 6px;
}

.grade-bar__left,
.grade-bar__wait {
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  color: var(--ink-muted);
}

.grade-bar__left {
  font-size: 14px;
  line-height: 18px;
  text-align: center;
}

.grade-bar__wait {
  font-size: 12px;
  line-height: 15px;
}

.grade-bar__left span {
  font-weight: 700;
}

.is-fresh {
  color: var(--study-new);
}

.is-learning {
  color: var(--study-learn);
}

.is-reviews {
  color: var(--study-due);
}

.is-now {
  text-decoration: underline;
  text-underline-offset: 3px;
}

/* All of them are as high, whatever they say. */
.grade-bar__button {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 48px;
  padding: 0 4px;
  border: 1px solid var(--line);
  border-radius: 12px;
  background: var(--surface);
  color: var(--ink);
  font-size: 16px;
  font-weight: 700;
  line-height: 1.2;
  touch-action: manipulation;
}

/* The time is above the name, and read after it. */
.grade-bar__button.is-answer {
  flex-direction: column-reverse;
}

.grade-bar__button span {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.grade-bar__button:disabled {
  opacity: 0.5;
}

.has-four .grade-bar__button {
  font-size: 15px;
}

/* The smallest phones have just enough room for four. */
@media (max-width: 359px) {
  .has-four .grade-bar__button {
    padding-inline: 0;
    font-size: 14px;
  }
}

.grade-bar.is-compact {
  min-height: 0;
}

.is-compact .grade-bar__button {
  height: 46px;
}

.grade-bar__button.is-good {
  border-color: color-mix(in srgb, #2f9e63 55%, transparent);
  background: color-mix(in srgb, #2f9e63 16%, var(--surface));
}

.grade-bar__button.is-bad {
  border-color: color-mix(in srgb, var(--accent) 45%, transparent);
  background: color-mix(in srgb, var(--accent) 12%, var(--surface));
}

.grade-bar__button:hover {
  background: var(--surface-hover);
}

.grade-bar__button.is-good:hover {
  background: color-mix(in srgb, #2f9e63 24%, var(--surface));
}

.grade-bar__button.is-bad:hover {
  background: color-mix(in srgb, var(--accent) 20%, var(--surface));
}

/* What is left goes beside its button. */
.is-compact:not(.is-revealed) {
  grid-template-columns: auto minmax(0, 1fr);
  align-items: center;
  column-gap: 14px;
}
</style>
