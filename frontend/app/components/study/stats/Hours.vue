<script setup lang="ts">
import type { StudyStats } from '~/utils/studyStats';
import { toneOf } from '~/utils/studyTones';

/** What was answered at each hour of the day, and how much of it was right. */
const props = defineProps<{ hours: StudyStats['hours'] }>();

const { t, locale } = useI18n();
const { formatPercent } = useFormat();
const { cards } = useDayTexts(() => 0);

const clock = computed(() => new Intl.DateTimeFormat(locale.value, { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' }));
const nameOf = (hour: number) => clock.value.format(hour * 3_600_000);
const most = computed(() => Math.max(1, ...props.hours.map(([answers]) => answers)));
const share = ([answers, right]: readonly [number, number]) => (answers > 0 ? Math.round((right / answers) * 100) / 100 : 0);
const texts = computed(() =>
  props.hours.map(([answers, right], hour) => {
    const said = `${nameOf(hour)} · ${cards(answers)}`;
    return answers > 0 ? `${said} · ${t('study.stats.right', { share: formatPercent(share([answers, right])) })}` : said;
  }),
);
const picked = ref<number | null>(null);
</script>

<template>
  <StudyStatsCard :title="t('study.stats.hours.title')" :picked="picked === null ? null : texts[picked]" :empty="hours.every(([answers]) => answers === 0)" data-testid="study-stats-hours">
    <p class="hours__name">{{ t('study.stats.reviews.title') }}</p>
    <StudyBars
      v-model:picked="picked"
      class="hours"
      :name="t('study.stats.hours.title')"
      :bars="hours.map(([answers]) => [[answers, toneOf('blue', 0.1 + 0.7 * (answers / most))]])"
      :texts="texts"
    />
    <p class="hours__name">{{ t('study.stats.hours.right') }}</p>
    <StudyBars
      v-model:picked="picked"
      silent
      class="hours"
      :name="t('study.stats.hours.right')"
      :bars="hours.map((hour) => [[share(hour), 'color-mix(in srgb, var(--ink) 35%, var(--study-panel))']])"
      :texts="[]"
      :top="1"
      :format="formatPercent"
      :axis="[0, 6, 12, 18, 23].map(nameOf)"
    />
  </StudyStatsCard>
</template>

<style scoped>
.hours {
  --bars-height: 62px;
}

.hours__name {
  font-size: 12px;
  line-height: 18px;
  color: var(--ink-muted);
}

.hours + .hours__name {
  margin-top: 8px;
}
</style>
