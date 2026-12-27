<script setup lang="ts">
import { agoText, type CardStats, cardsIn, dayBars, pointsFor, type Spread, type StatsRange } from '~/utils/studyStats';
import { toneAlong } from '~/utils/studyTones';

/** The cards that come back on each day, as "Future due" of Anki. The late ones are of today, or of the days they had. */
const props = defineProps<{ cards: CardStats; range: StatsRange }>();

const { t, locale } = useI18n();
const { formatNumber } = useFormat();
const { when, say, ends } = useDayTexts(() => props.cards.day);

const late = computed(() => Math.max(0, -(props.cards.due[0]?.[0] ?? 0)));
const wanted = ref(false);
const withLate = computed(() => wanted.value && late.value > 0);
const days = computed(() => (props.range === 'all' ? (props.cards.due.at(-1)?.[0] ?? 0) + 1 : props.range));
const bars = computed(() => {
  const before = withLate.value ? late.value : 0;
  const { span } = pointsFor(before + days.value);
  const [past, coming] = [Math.ceil(before / span), Math.ceil(days.value / span)];
  const due: Spread = props.cards.due.map(([day, count]) => [Math.max(-before, day), count]);
  return dayBars(due, -past * span, { span, points: past + coming });
});
const texts = computed(() => {
  const { day } = props.cards;
  return say(
    bars.value.map(({ from, to, cards }) => ({ name: when(day + from, day + to), value: cards })),
    { running: true },
  );
});
const facts = computed(() => {
  const { due, load } = props.cards;
  const total = bars.value.reduce((sum, { cards }) => sum + cards, 0);
  const tomorrow = due.find(([day]) => day === 1)?.[1] ?? 0;
  const perDay = (count: number) => t('study.stats.perDay', { count: formatNumber(Math.round(count)) });
  return [
    { name: t('study.stats.total'), value: formatNumber(total) },
    { name: t('study.stats.average'), value: perDay(total / days.value) },
    { name: t('study.due.tomorrow'), value: formatNumber(tomorrow) },
    { name: t('study.stats.due.load'), value: perDay(load) },
  ];
});
const picked = ref<number | null>(null);
</script>

<template>
  <StudyStatsCard :title="t('study.due.title')" :picked="picked === null ? null : texts[picked]" :empty="cardsIn(cards.due) === 0" data-testid="study-stats-due">
    <template v-if="late > 0" #tools>
      <button type="button" class="late" :aria-pressed="wanted" data-testid="study-stats-late" @click="wanted = !wanted">{{ t('study.stats.due.backlog') }}</button>
    </template>
    <StudyBars
      v-model:picked="picked"
      running
      :name="t('study.due.title')"
      :bars="bars.map(({ cards: count }, i) => [[count, toneAlong('green', [0.7, 0.3], i, bars.length)]])"
      :texts="texts"
      :axis="withLate ? [agoText(-late, locale), agoText(days, locale)] : ends(days, bars.length)"
      :start="bars.findIndex(({ from }) => from === 0)"
    />
    <StudyStatsFacts :facts="facts" />
  </StudyStatsCard>
</template>

<style scoped>
.late {
  height: 28px;
  padding-inline: 8px;
  border: 1px solid var(--line);
  border-radius: 7px;
  font-size: 12px;
  color: var(--ink-muted);
}

.late:hover {
  color: var(--ink);
}

.late[aria-pressed='true'] {
  background: var(--lift-strong);
  font-weight: 600;
  color: var(--ink);
}

@media (max-width: 640px) {
  .late {
    height: 32px;
    padding-inline: 12px;
    border: 0;
    border-radius: 9px;
    background: color-mix(in srgb, var(--ink) 7%, transparent);
    font-size: 13px;
  }
}
</style>
