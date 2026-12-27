<script setup lang="ts">
import type { WordsKnown } from '~/utils/studyStats';
import { toneAlong } from '~/utils/studyTones';

/** How many words the reader knew on each day. It is read apart, so it can come later than the rest or fail. */
const props = defineProps<{ words: WordsKnown | null; failed: boolean }>();
defineEmits<{ retry: [] }>();

const { t, locale } = useI18n();
const { formatNumber } = useFormat();

const points = computed(() => props.words?.points ?? []);
const today = computed(() => points.value.at(-1)?.day ?? 0);
const { when, ends } = useDayTexts(() => today.value);
const wordsText = (count: number) => t('study.words', { count: formatNumber(count) }, count);
const texts = computed(() => points.value.map(({ day, known }) => `${when(day)} · ${wordsText(known)}`));
/** With how many more or fewer than when the range began. */
const now = computed(() => {
  const known = points.value.at(-1)?.known ?? 0;
  const change = known - (points.value[0]?.known ?? 0);
  if (change === 0 || props.words?.range === 'all') return wordsText(known);
  return `${wordsText(known)} · ${new Intl.NumberFormat(locale.value, { signDisplay: 'always' }).format(change)}`;
});
const picked = ref<number | null>(null);
</script>

<template>
  <StudyStatsCard :title="t('study.stats.known')" :picked="picked === null ? null : texts[picked]" :empty="words !== null && points.every(({ known }) => known === 0)" data-testid="study-stats-known">
    <template v-if="words" #side>{{ now }}</template>
    <StudyStatsRetry v-if="failed" @retry="$emit('retry')" />
    <span v-else-if="!words" class="nd-spinner known__wait" role="status" :aria-label="t('study.loading')" />
    <StudyBars
      v-else
      v-model:picked="picked"
      :name="t('study.stats.known')"
      :bars="points.map(({ known }, i) => [[known, toneAlong('green', [0.4, 0.7], i, points.length)]])"
      :texts="texts"
      :axis="ends((points[0]?.day ?? 0) - today, points.length)"
      :start="points.length - 1"
    />
  </StudyStatsCard>
</template>

<style scoped>
.known__wait {
  margin: 56px auto;
}
</style>
