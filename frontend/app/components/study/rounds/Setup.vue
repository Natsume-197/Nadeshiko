<script setup lang="ts">
import { studyDayOf, studyDayStart } from '@brigadasos/nadeshiko-shared/studyDay';
import { canNotify, setNotices, wantsNotices } from '~/utils/roundNotices';
import type { StudySettings } from '~/utils/study';
import {
  formatHour,
  formatSpan,
  ROUND_LATE,
  ROUND_LIMITS,
  type RoundsAsked,
  roundsIn,
  type StudyRoundsState,
} from '~/utils/studyRounds';

/** Today's cards in rounds: in how long, how often, and what that comes to. */
const props = defineProps<{
  form: string;
  /** Null until the server says what is left. */
  state: StudyRoundsState | null;
  settings: StudySettings;
}>();
const emit = defineEmits<{ start: [asked: RoundsAsked] }>();

const HOURS = [2, 3, 4, 5, 6, 8, 10];
const EVERY = [30, 45, 60, 90, 120, 180];
const USUAL = { hours: 4, every: 60, late: 'spread' } as const;
const LATE_NAMES = { spread: 'lateSpread', carry: 'lateCarry' } as const;

const { t, locale } = useI18n();
const { formatNumber } = useFormat();

const hours = ref<number>(USUAL.hours);
const every = ref<number>(USUAL.every);
const late = ref<RoundsAsked['late']>(USUAL.late);
const cards = ref(0);
const now = ref(Date.now());
const hasNotices = ref(wantsNotices());
const isBlocked = ref(false);

const nearest = (choices: readonly number[], to: number) =>
  choices.reduce((best, one) => (Math.abs(one - to) < Math.abs(best - to) ? one : best));
/** The ones of today again, or as the last time. */
watch(
  () => props.state,
  (state) => {
    if (!state) return;
    const { rounds, last, left } = state;
    const minutes = rounds ? (rounds.until - rounds.from) / 60_000 : last?.minutes;
    hours.value = nearest(HOURS, (minutes ?? USUAL.hours * 60) / 60);
    every.value = nearest(EVERY, (rounds ?? last)?.every ?? USUAL.every);
    late.value = (rounds ?? last)?.late ?? USUAL.late;
    cards.value = left;
    now.value = Date.now();
  },
  { immediate: true },
);

const span = (minutes: number) => formatSpan(minutes, locale.value);
const cardsText = (count: number) => t('study.rounds.waiting', { count: formatNumber(count) }, count);
const withins = computed(() => HOURS.map((value) => ({ value, label: span(value * 60) })));
const everies = computed(() => EVERY.map((value) => ({ value, label: span(value) })));
const lates = computed(() => ROUND_LATE.map((value) => ({ value, label: t(`study.rounds.${LATE_NAMES[value]}`) })));

/** They end with the study day: another one brings other cards. */
const until = computed(() => {
  const { timeZone, dayStartHour } = props.settings;
  const end = studyDayStart(studyDayOf(now.value, timeZone, dayStartHour) + 1, timeZone, dayStartHour);
  return Math.min(now.value + hours.value * 3_600_000, end);
});
const plan = computed(() => {
  const rounds = roundsIn((until.value - now.value) / 60_000, every.value);
  const each = Math.ceil(cards.value / rounds);
  return { rounds, each, minutes: (each * (props.state?.pace ?? 0)) / 60 };
});

async function changeNotices(on: boolean) {
  hasNotices.value = await setNotices(on);
  isBlocked.value = on && !hasNotices.value;
}
const notices = computed({ get: () => hasNotices.value, set: (on) => void changeNotices(on) });

function start() {
  const { left = 0 } = props.state ?? {};
  emit('start', {
    minutes: hours.value * 60,
    every: every.value,
    late: late.value,
    // All of them goes on being all of them if there are more later.
    cards: cards.value >= left ? null : cards.value,
  });
}
</script>

<template>
  <form :id="form" class="rounds" @submit.prevent="start">
    <span v-if="!state" class="nd-spinner" role="status" :aria-label="t('study.loading')" />
    <template v-else>
      <StudySettingsList>
        <StudyLine :name="t('study.rounds.within')">
          <StudySelect v-model="hours" :options="withins" :name="t('study.rounds.within')" test-id="study-rounds-hours" />
        </StudyLine>
        <StudyLine :name="t('study.rounds.every')">
          <StudySelect v-model="every" :options="everies" :name="t('study.rounds.every')" test-id="study-rounds-every" />
        </StudyLine>
        <StudyLine :name="t('study.rounds.cards')" :about="t('study.rounds.cardsAbout', { count: formatNumber(state.left) })">
          <StudyStepper v-model="cards" :label="t('study.rounds.cards')" :min="1" :max="Math.max(1, Math.min(state.left, ROUND_LIMITS.cards[1]))" :step="5" data-testid="study-rounds-cards" />
        </StudyLine>
        <StudyLine :name="t('study.rounds.late')">
          <StudySelect v-model="late" :options="lates" :name="t('study.rounds.late')" test-id="study-rounds-late" />
        </StudyLine>
        <StudyLine v-if="canNotify()" :name="t('study.rounds.notify')">
          <template #note><small role="status">{{ t(isBlocked ? 'study.rounds.notifyBlocked' : 'study.rounds.notifyAbout') }}</small></template>
          <StudySwitch v-model="notices" :label="t('study.rounds.notify')" data-testid="study-rounds-notify" />
        </StudyLine>
      </StudySettingsList>
      <div class="rounds__plan" role="status" data-testid="study-rounds-plan">
        <p class="rounds__total">{{ t('study.rounds.plan', { count: plan.rounds, cards: cardsText(plan.each) }, plan.rounds) }}</p>
        <p>{{ t('study.rounds.planTime', { time: span(plan.minutes), hour: formatHour(until, locale) }) }}</p>
        <p v-if="plan.minutes > every" class="rounds__warning">{{ t('study.rounds.tooTight') }}</p>
        <p v-if="state.last && state.last.done > 0">{{ t('study.rounds.last', { count: cardsText(state.last.done), time: span(state.last.minutes) }) }}</p>
      </div>
    </template>
  </form>
</template>

<style scoped>
.rounds {
  display: grid;
  min-height: 120px;
  gap: 20px;
}

.rounds > .nd-spinner {
  margin: auto;
}

.rounds__plan {
  display: grid;
  gap: 2px;
  padding: 14px 16px;
  border-radius: 8px;
  background: var(--surface-lift);
  font-size: 14px;
  line-height: 1.5;
  color: var(--ink-muted);
}

.rounds__total {
  font-size: 16px;
  font-weight: 600;
  color: var(--ink);
}

.rounds__warning {
  color: var(--ink);
}
</style>
