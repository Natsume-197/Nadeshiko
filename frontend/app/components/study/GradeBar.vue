<script setup lang="ts">
import {
  type CardsLeft,
  RATING_FAILED,
  RATING_KNEW,
  type StudyRating,
  type StudySchedule,
} from '@brigadasos/nadeshiko-shared/study';
import { formatWait, type StudyKey } from '~/utils/study';
import { type ChangedKeys, keyLabel, keyRows } from '~/utils/studyKeys';

/** The buttons under the card, as in Anki: "Show answer" with what is left above it, and then one per answer with when
 * the card comes back. */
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
  /** The keys of the review, for each button to say its own. Without them none does. */
  keys?: ChangedKeys | null;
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
  const options: Array<{ rating: StudyRating; tone: 'bad' | 'plain' | 'good'; label: string; key: StudyKey }> =
    props.late
      ? [{ rating: RATING_FAILED, tone: 'bad', label: t('study.review.goOn'), key: 'reveal' }]
      : props.buttons === 4
        ? [
            { rating: 1, tone: 'bad', label: t('study.review.again'), key: 'again' },
            { rating: 2, tone: 'plain', label: t('study.review.hard'), key: 'hard' },
            { rating: 3, tone: 'good', label: t('study.review.good'), key: 'good' },
            { rating: 4, tone: 'plain', label: t('study.review.easy'), key: 'easy' },
          ]
        : [
            { rating: RATING_FAILED, tone: 'bad', label: t('study.review.failed'), key: 'again' },
            { rating: RATING_KNEW, tone: 'good', label: t('study.review.knew'), key: 'good' },
          ];
  return options.map((option) => ({
    ...option,
    wait: props.previews ? formatWait(props.previews[option.rating], props.now, locale.value) : '',
  }));
});

/** What each key is called on its button, by what it does. */
const hints = computed(
  () =>
    new Map(
      (props.keys ? keyRows(props.keys, props.buttons === 4) : []).map(({ action, key }) => [
        action,
        key && keyLabel(key, t('study.keys.space')),
      ]),
    ),
);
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
        {{ t('study.review.showAnswer') }}<kbd v-if="hints.get('reveal')" class="grade-bar__key" aria-hidden="true">{{ hints.get('reveal') }}</kbd>
      </button>
    </template>
    <template v-else>
      <button
        v-for="option in answers"
        :key="option.rating"
        type="button"
        class="grade-bar__answer"
        :class="`is-${option.tone}`"
        :disabled="busy"
        :data-testid="`study-answer-${option.rating}`"
        @click="answer(option.rating)"
      >
        <span class="grade-bar__button">
          {{ option.label }}<kbd v-if="hints.get(option.key)" class="grade-bar__key" aria-hidden="true">{{ hints.get(option.key) }}</kbd>
        </span>
        <span class="grade-bar__wait">{{ late ? [t('study.review.tooLate'), option.wait].filter(Boolean).join(' · ') : option.wait }}</span>
      </button>
    </template>
  </div>
</template>

<style scoped>
.grade-bar {
  display: grid;
  grid-auto-columns: minmax(0, 1fr);
  gap: 4px 10px;
}

.grade-bar.is-revealed {
  grid-auto-flow: column;
}

.grade-bar.has-four {
  column-gap: 6px;
}

.grade-bar__left,
.grade-bar__wait {
  min-height: 18px;
  font-size: 13px;
  font-weight: 500;
  line-height: 18px;
  font-variant-numeric: tabular-nums;
  color: var(--ink-muted);
  text-align: center;
}

.grade-bar__left {
  font-size: 14px;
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

/* The time is above the name, and read after it. */
.grade-bar__answer {
  display: flex;
  flex-direction: column-reverse;
  gap: 4px;
  touch-action: manipulation;
}

.grade-bar__answer:disabled {
  opacity: 0.5;
}

.grade-bar__button {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  min-height: 48px;
  padding: 6px;
  border: 1px solid var(--line);
  border-radius: 12px;
  background: var(--surface);
  color: var(--ink);
  font-size: 16px;
  font-weight: 700;
  line-height: 1.2;
  touch-action: manipulation;
}

.has-four .grade-bar__button {
  font-size: 15px;
}

.is-compact .grade-bar__button {
  min-height: 46px;
}

.grade-bar__key {
  min-width: 20px;
  padding: 2px 5px;
  border: 1px solid color-mix(in srgb, var(--ink) 22%, transparent);
  border-radius: 5px;
  font-family: inherit;
  font-size: 12px;
  font-weight: 600;
  line-height: 1.2;
  color: var(--ink-muted);
}

/* Nothing tells of a keyboard, but whoever has a mouse has one. */
@media not all and (any-pointer: fine) {
  .grade-bar__key {
    display: none;
  }
}

.is-good .grade-bar__button {
  border-color: color-mix(in srgb, #2f9e63 55%, transparent);
  background: color-mix(in srgb, #2f9e63 16%, var(--surface));
}

.is-bad .grade-bar__button {
  border-color: color-mix(in srgb, var(--accent) 45%, transparent);
  background: color-mix(in srgb, var(--accent) 12%, var(--surface));
}

.grade-bar__button:hover,
.grade-bar__answer:hover .grade-bar__button {
  background: var(--surface-hover);
}

.is-good:hover .grade-bar__button {
  background: color-mix(in srgb, #2f9e63 24%, var(--surface));
}

.is-bad:hover .grade-bar__button {
  background: color-mix(in srgb, var(--accent) 20%, var(--surface));
}

/* What is left goes beside its button, and when each word comes back, inside. */
.is-compact:not(.is-revealed) {
  grid-template-columns: auto minmax(0, 1fr);
  align-items: center;
  column-gap: 14px;
}

.is-compact .grade-bar__answer {
  display: grid;
}

.is-compact .grade-bar__answer > * {
  grid-area: 1 / 1;
}

.is-compact .grade-bar__answer:has(.grade-bar__wait:not(:empty)) .grade-bar__button {
  padding-block: 4px 18px;
}

.is-compact .grade-bar__wait {
  z-index: 1;
  align-self: end;
  min-height: 0;
  padding-bottom: 5px;
  font-size: 12px;
  line-height: 14px;
}
</style>
