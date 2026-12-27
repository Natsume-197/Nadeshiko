<script setup lang="ts">
import { reaches, type Spread } from '~/utils/studyStats';
import { toneOf } from '~/utils/studyTones';

/** How many cards there are at each percent, where the reader wants to see. A high one is good, or it is `hard`. */
const props = defineProps<{ title: string; percents: readonly number[]; hard?: boolean }>();

const { t, locale } = useI18n();
const { formatPercent } = useFormat();
const { cards: cardsText } = useDayTexts(() => 0);

const zoom = ref<0.5 | 0.95 | 1>(1);
const zooms = computed(() => [
  { value: 0.5 as const, label: formatPercent(0.5) },
  { value: 0.95 as const, label: formatPercent(0.95) },
  { value: 1 as const, label: t('study.stats.range.all') },
]);
const spread = computed((): Spread => props.percents.map((cards, percent) => [percent, cards]));
const total = computed(() => props.percents.reduce((sum, cards) => sum + cards, 0));

/** The bars are of whole percents, from ten to twenty of them unless there is less to see. */
const bars = computed(() => {
  const aside = (1 - zoom.value) / 2;
  const [low, high] = zoom.value === 1 ? [0, 100] : [reaches(spread.value, aside), reaches(spread.value, 1 - aside) + 1];
  const size = [1, 2, 5, 10].find((one) => (high - low) / one <= 12) ?? 10;
  const [from, to] = [Math.floor(low / size) * size, Math.ceil(high / size) * size];
  return Array.from({ length: (to - from) / size }, (_, i) => {
    const first = from + i * size;
    return { from: first, to: first + size, cards: props.percents.slice(first, first + size).reduce((sum, one) => sum + one, 0) };
  });
});
const range = computed(() => new Intl.NumberFormat(locale.value, { style: 'percent' }));
const texts = computed(() =>
  bars.value.map(({ from, to, cards }) => `${range.value.formatRange(from / 100, to / 100)} · ${cardsText(cards)}`),
);
const axis = computed(() => {
  const [from, to] = [bars.value[0]?.from ?? 0, bars.value.at(-1)?.to ?? 100];
  return [from, ...((to - from) % 2 === 0 ? [(from + to) / 2] : []), to].map((percent) => formatPercent(percent / 100));
});
const middle = computed(() => {
  if (props.hard) return t('study.stats.median', { value: formatPercent(reaches(spread.value, 0.5) / 100) });
  const sum = props.percents.reduce((all, cards, percent) => all + (percent + 0.5) * cards, 0);
  return t('study.stats.mean', { value: formatPercent(Math.round(sum / total.value) / 100) });
});
const picked = ref<number | null>(null);
</script>

<template>
  <StudyStatsCard :title="title" :picked="picked === null ? null : texts[picked]" :empty="total === 0">
    <template #side>{{ middle }}</template>
    <template #tools><StudySelect v-model="zoom" small :name="t('study.stats.zoom')" :options="zooms" /></template>
    <StudyBars
      v-model:picked="picked"
      :name="title"
      :bars="bars.map(({ from, to, cards }) => [[cards, toneOf('ease', hard ? 1 - (from + to) / 200 : (from + to) / 200)]])"
      :texts="texts"
      :axis="axis"
    />
  </StudyStatsCard>
</template>
