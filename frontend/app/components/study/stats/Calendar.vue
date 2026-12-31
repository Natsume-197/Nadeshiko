<script setup lang="ts">
import { mdiChevronLeft, mdiChevronRight } from '@mdi/js';
import { historyOf } from '~/utils/studyHistory';
import { mondayOf, newYear, type StudyHistory, yearOf } from '~/utils/studyStats';

/** The days that the reader studied, year by year. */
const props = defineProps<{ history: StudyHistory; deck: number | null }>();

const { t } = useI18n();
const { formatNumber } = useFormat();
const router = useRouter();
const localePath = useLocalePath();
const { when, cards } = useDayTexts(() => props.history.day);

const last = computed(() => yearOf(props.history.day));
const oldest = computed(() => yearOf(props.history.since ?? props.history.day));
const wanted = ref<number | null>(null);
const year = computed(() => Math.min(last.value, Math.max(oldest.value, wanted.value ?? last.value)));
const from = computed(() => newYear(year.value));
const until = computed(() => newYear(year.value + 1) - 1);
const first = computed(() => mondayOf(from.value));
const weeks = computed(() => (mondayOf(until.value) - first.value) / 7 + 1);

const picked = ref<number | null>(null);
const counts = computed(() => new Map(props.history.days));
const text = computed(() => {
  const day = picked.value ?? Math.min(props.history.day, until.value);
  return `${when(day)} · ${cards(counts.value.get(day) ?? 0)}`;
});

/** On a phone some months are in sight: the last ones there are. */
const strip = useTemplateRef<HTMLElement>('strip');
function showLast() {
  const seen = strip.value;
  if (!seen) return;
  const weeksAfter = (mondayOf(until.value) - mondayOf(Math.min(props.history.day, until.value))) / 7;
  seen.scrollLeft = seen.scrollWidth * (1 - weeksAfter / weeks.value) - seen.clientWidth;
}
onMounted(showLast);
watch(year, showLast, { flush: 'post' });
</script>

<template>
  <StudyStatsCard class="calendar" :title="t('study.stats.calendar.title')" :picked="picked === null ? null : text" data-testid="study-stats-calendar">
    <template v-if="history.streak > 0" #side>{{ t('study.days.inARow', { count: formatNumber(history.streak) }, history.streak) }}</template>
    <template #tools>
      <div class="calendar__year">
        <button type="button" class="nd-study-icon" :aria-label="t('study.stats.calendar.before')" :disabled="year <= oldest" data-testid="study-stats-year-before" @click="wanted = year - 1">
          <UiBaseIcon :path="mdiChevronLeft" w="w-5" h="h-5" :size="18" />
        </button>
        <b>{{ year }}</b>
        <button type="button" class="nd-study-icon" :aria-label="t('study.stats.calendar.after')" :disabled="year >= last" data-testid="study-stats-year-after" @click="wanted = year + 1">
          <UiBaseIcon :path="mdiChevronRight" w="w-5" h="h-5" :size="18" />
        </button>
      </div>
    </template>
    <div ref="strip" class="calendar__strip">
      <StudyHeat
        v-model:picked="picked"
        class="calendar__days"
        :name="t('study.stats.calendar.title')"
        :text="text"
        :days="history.days"
        :first="first"
        :weeks="weeks"
        :today="history.day"
        :from="from"
        :until="until"
        @open="router.push(localePath(historyOf({ day: $event, deck })))"
      />
    </div>
  </StudyStatsCard>
</template>

<style scoped>
.calendar__year {
  display: flex;
  align-items: center;
  font-size: 14px;
  font-variant-numeric: tabular-nums;
}

.calendar__year b {
  font-weight: 600;
}

@media (max-width: 640px) {
  /* Its margins are inside, for the marks at the sides to be seen whole. */
  .calendar__strip {
    margin: 0 -20px;
    padding: 2px 20px;
    overflow-x: auto;
    scrollbar-width: none;
  }

  .calendar__days {
    width: calc((100% + 3px) / 23 * 53 - 3px);
    touch-action: pan-x pan-y;
  }
}
</style>
