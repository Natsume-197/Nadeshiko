<script setup lang="ts">
import { mdiClose, mdiCloudOffOutline, mdiDotsVertical, mdiUndoVariant } from '@mdi/js';
import type { StudyRating } from '@brigadasos/nadeshiko-shared/study';
import type { ReviewSession } from '~/composables/useReviewSession';
import { useDayShare } from '~/composables/useDayShare';
import { useStudyView } from '~/composables/useStudyView';
import { formatClock } from '~/utils/episodePrep';
import type { RoundsView } from '~/utils/studyRounds';

/** What is around the cards of a review, whatever they are: how far it has got, what went wrong and the answers. */
const props = defineProps<{
  session: ReviewSession;
  title: string;
  buttons: 2 | 4;
  /** The card is drawn in a frame. */
  framed: boolean;
  /** Some of its cards are, so what is around them stays where it is with the others too. */
  wide?: boolean;
  /** Its cards are the ones this device keeps. */
  kept?: boolean;
  /** The buttons do not say when they would bring the card back. */
  hideWaits?: boolean;
  /** Says how long the session has lasted. */
  clock?: boolean;
  /** The time to answer this card is over, and it is failed. */
  late?: boolean;
  /** What was just answered to the card before this one. */
  said?: { id: number; rating: StudyRating } | null;
  /** The rounds of the day, if the session is part of them. */
  round?: RoundsView | null;
  /** Another page is on its way. */
  leaving?: boolean;
}>();
/** `exiting`: they are at the button to leave, and have not pressed it yet. */
const emit = defineEmits<{ reveal: []; answer: [rating: StudyRating]; undo: []; exiting: [] }>();

const { t } = useI18n();
const { formatNumber } = useFormat();
const router = useRouter();
const localePath = useLocalePath();
const account = userStore();
const {
  status,
  current,
  restReason,
  progress,
  left,
  kind,
  canUndo,
  revealed,
  previews,
  busy,
  unsent,
  offline,
  signedOut,
  otherReader,
  isWrappingUp,
  toWrapUp,
} = props.session;
const { width, compact } = useStudyView();

/** Whose session this is, whoever signs in later. */
const reader = Number(account.userId);
const { isLoginModalOpen, openLoginModal } = useLoginModal();
watch(isLoginModalOpen, (open) => {
  if (!open && signedOut.value) void props.session.resume();
});

// Somebody else is signed in now, here or from another tab: their own numbers come next, and the answers that wait on
// this device are for whoever gave them.
watch(otherReader, (other) => {
  if (other) void account.getBasicInfo();
});
watch(
  () => account.userId,
  (id) => {
    if (id && Number(id) !== reader) void router.replace(localePath('/study'));
  },
);

/** The moment the waits on the buttons are counted from. */
const now = ref(0);
watch(previews, () => {
  now.value = props.session.now();
});

/** How far the day has got, whatever part of it this session is. */
const share = useDayShare({
  isLoading: () => status.value === 'loading',
  isOver: () => status.value === 'done' && !isWrappingUp.value && progress.value.done > 0,
  progress: () => progress.value,
});
const roundNow = computed(() => (props.round?.status === 'open' ? props.round : null));
/** Where each round ends on the bar, for the ones that do before the day. */
const marks = computed(() => {
  const { done, total } = progress.value;
  const begun = done + left.value.learning;
  const places = roundNow.value?.stops.map((stop) => (begun + stop) / total) ?? [];
  return [...new Set(places)].filter((place) => place > 0 && place < 1);
});

/** More cards are on their way, or another page: the last one stays in sight, though nothing can be done with it. */
const isBetween = computed(() => current.value !== null && (status.value === 'waiting' || props.leaving));
const hasCard = computed(() => status.value === 'card' || isBetween.value);
const isWaiting = computed(
  () => status.value === 'loading' || (!isBetween.value && (status.value === 'waiting' || (status.value === 'done' && props.leaving))),
);

/** Seconds with a card in front of them. */
const seconds = ref(0);
const lasted = computed(() => formatClock(seconds.value * 1000));
let ticking: ReturnType<typeof setInterval> | undefined;

onMounted(() => {
  void props.session.start();
  ticking = setInterval(() => {
    if (status.value === 'card' && !document.hidden) seconds.value += 1;
  }, 1000);
});
onBeforeUnmount(() => {
  clearInterval(ticking);
  props.session.stop();
});
</script>

<template>
  <div class="review" :class="[`width-${width}`, { 'is-wide': wide, 'is-framed': framed && hasCard, 'is-compact': compact, 'is-card': hasCard, 'is-between': isBetween }]" data-testid="study-review">
    <h1 class="sr-only">{{ title }}</h1>
    <header class="review__bar">
      <NuxtLink :to="localePath('/study')" class="review__icon" :aria-label="t('study.review.exit')" :title="t('study.review.exit')" data-testid="study-exit" @pointerenter="emit('exiting')" @focus="emit('exiting')">
        <UiBaseIcon :path="mdiClose" :size="22" />
      </NuxtLink>
      <div
        class="review__progress"
        role="progressbar"
        :aria-label="t('study.review.progress')"
        :aria-valuenow="progress.done"
        aria-valuemin="0"
        :aria-valuemax="progress.total"
      >
        <i :style="{ width: `${share * 100}%` }" />
        <b v-for="mark in marks" :key="mark" :style="{ left: `${mark * 100}%` }" data-testid="study-round-end" />
      </div>
      <span v-if="progress.total > 0 && !isWrappingUp" class="review__clock" aria-hidden="true" data-testid="study-day-cards">{{ formatNumber(progress.done) }} / {{ formatNumber(progress.total) }}</span>
      <span v-if="roundNow && !isWrappingUp" class="review__clock" data-testid="study-round">
        {{ t('study.rounds.round', { number: roundNow.index + 1, of: roundNow.rounds.length }) }}
      </span>
      <span v-if="clock" class="review__clock" role="timer" :aria-label="t('study.settings.clock')" data-testid="study-clock">{{ lasted }}</span>
      <span v-if="status === 'card' && isWrappingUp" class="review__clock" role="status" data-testid="study-wrap-up-left">
        {{ t('study.review.wrapUp.left', { count: toWrapUp }, toWrapUp) }}
      </span>
      <StudyAnswerDots v-if="said && status === 'card' && !leaving" :key="said.id" :rating="said.rating" />
      <div class="review__buttons">
        <button type="button" class="review__icon" :disabled="!canUndo" :aria-label="t('study.review.undo')" :title="t('study.review.undo')" data-testid="study-undo" @click="emit('undo')">
          <UiBaseIcon :path="mdiUndoVariant" :size="22" />
        </button>
        <StudyMoreMenu id="nd-study-session" :label="t('study.review.more')" :icon="mdiDotsVertical" :size="22" button-class="review__icon" width="min-w-56" test-id="study-session-more">
          <slot name="menu" />
        </StudyMoreMenu>
      </div>
    </header>

    <p v-if="signedOut" class="review__notice" role="alert" data-testid="study-signed-out">
      {{ t('study.review.signedOut') }}
      <button type="button" class="nd-btn nd-btn-sm" @click="openLoginModal('study')">{{ t('study.review.signIn') }}</button>
    </p>
    <p v-else-if="offline && (unsent > 0 || kept)" class="review__notice" role="status" data-testid="study-offline">
      <UiBaseIcon :path="mdiCloudOffOutline" w="w-4" h="h-4" size="16" />
      {{ unsent > 0 ? t('study.review.unsent', { count: unsent }, unsent) : t('study.offline.using') }}
    </p>

    <div v-if="isWaiting" class="review__wait" role="status" :aria-label="t('study.loading')">
      <span class="review__spinner" aria-hidden="true" />
    </div>

    <div v-else-if="status === 'error'" class="review__wait" data-testid="study-error">
      <p v-if="!signedOut">{{ t('study.review.loadFailed') }}</p>
      <button type="button" class="review__tool" @click="session.start()">{{ t('study.review.retry') }}</button>
    </div>

    <slot v-else-if="status === 'done' && !isBetween" name="end" />

    <StudyRestScreen
      v-else-if="status === 'rest'"
      :reason="restReason"
      :done="progress.done"
      :left="progress.total - progress.done"
      :round="round"
      @go-on="session.goOn()"
    />

    <template v-else>
      <div class="review__body" :inert="isBetween || undefined"><slot /></div>
      <div v-if="isBetween" class="review__between" role="status" :aria-label="t('study.loading')" data-testid="study-between">
        <span class="review__spinner" aria-hidden="true" />
      </div>
      <footer class="review__grades" :inert="isBetween || undefined">
        <!-- Under a tall card nobody would see it. -->
        <slot name="notice" />
        <StudyGradeBar
          :left="left"
          :kind="kind"
          :revealed="revealed"
          :buttons="buttons"
          :previews="hideWaits ? null : previews"
          :now="now"
          :busy="busy"
          :late="late"
          :compact="compact"
          @reveal="emit('reveal')"
          @answer="(rating) => emit('answer', rating)"
        />
      </footer>
    </template>
  </div>
</template>

<style scoped>
.review {
  /* A card in a frame has a page of its own to lay out, and takes more. */
  --review-width: 820px;
  --review-frame: 1100px;
  display: flex;
  flex-direction: column;
  min-height: 100dvh;
  max-width: var(--review-width);
  margin-inline: auto;
}

.review.width-narrow {
  --review-width: 640px;
  --review-frame: 820px;
}

.review.width-wide {
  --review-width: 1100px;
  --review-frame: 1440px;
}

.review.width-full {
  --review-width: 100%;
  --review-frame: 100%;
}

.review__bar {
  position: relative;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 12px;
}

.review__buttons {
  display: flex;
}

/* The one of the menu is drawn by another component. */
.review :deep(.review__icon) {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-width: 44px;
  height: 44px;
  border-radius: 10px;
  color: var(--ink-muted);
  font-size: 14px;
  font-weight: 600;
}

.review :deep(.review__icon:disabled) {
  opacity: 0.4;
}

.review :deep(:is(.review__icon:hover:not(:disabled), .review__icon[aria-expanded='true'])) {
  background: var(--surface-hover);
  color: var(--ink);
}

.review__progress {
  position: relative;
  flex: 1;
  height: 6px;
  overflow: hidden;
  border-radius: 999px;
  background: var(--surface-hover);
}

.review__clock {
  font-size: 14px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  color: var(--ink-muted);
}

/* A gap in the bar. */
.review__progress b {
  position: absolute;
  inset-block: 0;
  width: 3px;
  background: var(--surface);
}

.review__progress i {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: var(--accent);
  transition: width 0.2s ease-out;
}

.review__body {
  display: flex;
  flex: 1;
  flex-direction: column;
  padding: 4px 12px 2px;
}

.review :deep(.review__tool) {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 40px;
  min-width: 40px;
  padding: 0 12px;
  border-radius: 10px;
  color: var(--ink-muted);
  font-size: 14px;
  font-weight: 600;
}

.review :deep(.review__tool:disabled) {
  opacity: 0.4;
}

.review :deep(.review__tool:hover:not(:disabled)) {
  background: var(--surface-hover);
  color: var(--ink);
}

.review :deep(.review__notice) {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 6px;
  margin: 8px 12px 6px;
  font-size: 14px;
  color: var(--ink-muted);
  text-align: center;
}

.review__grades {
  position: sticky;
  bottom: 0;
  z-index: 10;
  padding: 10px 12px calc(12px + env(safe-area-inset-bottom));
  background: linear-gradient(to top, var(--background) calc(100% - 10px), transparent);
}

/* The bar and the buttons stay where they are, as in Anki: what does not fit scrolls inside the card. On a screen with
 * no room for the three, the page scrolls. */
@media (min-height: 320px) {
  :global(html:has(.review.is-card)) {
    overflow: hidden;
  }

  /* Whatever an extension leaves under the page would let a focus move it. */
  :global(html:has(.review.is-card) body) {
    position: relative;
    height: 100dvh;
    overflow: clip;
  }

  .review.is-card {
    height: 100dvh;
  }

  .review.is-card .review__body {
    min-height: 0;
  }

  .review.is-card .review__body > :deep(:not(.review-card, .card-stage)) {
    flex-shrink: 0;
  }
}

/* A phone on its side: next to the help with a word, the card may be left with too little. */
@media (min-height: 320px) and (max-height: 480px) {
  .review.is-card .review__body {
    overflow: hidden auto;
  }
}

/* A card in a frame scrolls inside it, and the frame takes all the room there is, as Anki's window does. */
.review.is-framed {
  height: 100dvh;
}

.review.is-framed .review__body {
  min-height: 0;
}

.review:is(.is-framed, .is-wide) {
  max-width: var(--review-frame);
}

.review.is-wide:not(.is-framed) .review__body,
.review:is(.is-framed, .is-wide) .review__grades {
  width: 100%;
  max-width: var(--review-width);
  margin-inline: auto;
}

/* From one side of a large screen to the other, the buttons would be too far apart. */
.review.width-full .review__grades {
  width: 100%;
  max-width: 1100px;
  margin-inline: auto;
}

.review.is-compact .review__bar {
  --dots-bottom: 7px;
  padding: 2px 8px;
}

.review.is-compact .review__body {
  padding: 2px 8px;
}

.review.is-compact .review__grades {
  padding: 6px 8px calc(8px + env(safe-area-inset-bottom));
}

.review__wait {
  display: flex;
  flex: 1;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 14px;
  padding: 40px 20px;
  color: var(--ink-muted);
  text-align: center;
}

/* Only when it takes a while: nobody has to see a short wait. */
.review__spinner {
  width: 32px;
  height: 32px;
  border: 3px solid var(--line);
  border-top-color: var(--accent);
  border-radius: 50%;
  animation:
    review-spin 0.8s linear infinite,
    review-appear 0.2s ease-out 0.4s backwards;
}

/* Over the card that is done. */
.review__between {
  position: fixed;
  inset: 0;
  z-index: 11;
  display: grid;
  place-items: center;
  pointer-events: none;
}

.review.is-between :is(.review__body, .review__grades) {
  opacity: 0.35;
  transition: opacity 0.2s ease-out 0.4s;
}

@keyframes review-spin {
  to {
    transform: rotate(360deg);
  }
}

@keyframes review-appear {
  from {
    opacity: 0;
  }
}

@media (prefers-reduced-motion: reduce) {
  .review__progress i {
    transition: none;
  }

  .review__spinner {
    animation-duration: 3s, 0.2s;
  }
}
</style>
