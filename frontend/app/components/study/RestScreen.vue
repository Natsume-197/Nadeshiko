<script setup lang="ts">
import { mdiCoffeeOutline, mdiPause } from '@mdi/js';
import type { RestReason } from '~/composables/useReviewSession';
import { formatHour, type RoundsView } from '~/utils/studyRounds';
import EndScreen from './EndScreen.vue';

/** A stop in the middle of a session. What is left waits. */
const props = defineProps<{
  reason: RestReason;
  done: number;
  left: number;
  /** The rounds of the day, when it stops for one of them. */
  round?: RoundsView | null;
}>();
const emit = defineEmits<{ goOn: [] }>();

/** What was pressed to answer the last card was not meant for this button. */
const DOUBLE_PRESS_MS = 400;

const { t, locale } = useI18n();
const { formatNumber } = useFormat();
const button = useTemplateRef<HTMLButtonElement>('button');
let since = 0;
onMounted(() => {
  since = Date.now();
  // The same key that shows an answer goes on from here.
  button.value?.focus({ preventScroll: true });
});
/** Between two rounds: the one just done, or the next one once it opens. */
const rounds = computed(() => {
  const { round, reason } = props;
  if (reason !== 'round' || !round) return null;
  const which = { number: round.index + 1, of: round.rounds.length };
  const count = (cards: number) => t('study.rounds.waiting', { count: formatNumber(cards) }, cards);
  if (round.status === 'open') return { title: t('study.rounds.opened', which), about: count(round.cards - round.done) };
  if (round.status === 'finished') return { title: t('study.rounds.finished'), about: t('study.rounds.restAll', { count: count(round.all) }) };
  return {
    title: t('study.rounds.restTitle', which),
    about: round.hasNext ? t('study.rounds.restNext', { hour: formatHour(round.ends, locale.value) }) : '',
  };
});
const title = computed(() => rounds.value?.title ?? t(`study.rest.${props.reason === 'round' ? 'stretch' : props.reason}`));
/** To stop is what a round is for, so to go on is not the first thing at hand. */
const isOver = computed(() => props.reason === 'round' && props.round?.status !== 'open');
const goOn = () => Date.now() - since >= DOUBLE_PRESS_MS && emit('goOn');
</script>

<template>
  <EndScreen :title="title" :icon="reason === 'away' ? mdiPause : mdiCoffeeOutline" data-testid="study-rest">
    <p class="session-end__today">{{ t('study.rest.numbers', { done: formatNumber(done), left: formatNumber(left) }) }}</p>
    <p v-if="rounds?.about" class="session-end__next" role="status" data-testid="study-rest-round">{{ rounds.about }}</p>
    <p v-if="reason === 'away'" class="session-end__next">{{ t('study.rest.awayAbout') }}</p>
    <template v-if="!isOver" #first>
      <button ref="button" type="button" class="nd-btn-accent" data-testid="study-rest-go-on" @click="goOn">{{ t('study.review.goOn') }}</button>
    </template>
    <template v-else #actions>
      <button type="button" class="nd-btn" data-testid="study-rest-go-on" @click="goOn">{{ t('study.review.goOn') }}</button>
    </template>
  </EndScreen>
</template>
