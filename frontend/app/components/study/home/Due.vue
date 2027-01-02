<script setup lang="ts">
import type { StudyCalendar } from '~/utils/studyStats';
import { toneAlong } from '~/utils/studyTones';

/** The cards that come back in each of the next days, as "Future due" of Anki. */
const props = defineProps<{
  calendar: StudyCalendar;
  /** All that there is to do today, with the new words too. */
  today: number;
}>();

const { t } = useI18n();
const { formatNumber } = useFormat();

const days = computed(() => props.calendar.coming.map(({ due }, after) => (after === 0 ? props.today : due)));
const bars = computed(() =>
  days.value.map((due, after) => [[due, toneAlong('green', [0.7, 0.3], after, days.value.length)] as const]),
);
const nameOf = (after: number) =>
  after === 0
    ? t('study.today.title')
    : after === 1
      ? t('study.due.tomorrow')
      : t('study.due.inDays', { count: after }, after);
const texts = computed(() =>
  days.value.map((due, after) => `${nameOf(after)} · ${t('study.cards.count', { count: formatNumber(due) }, due)}`),
);
const picked = ref<number | null>(null);
</script>

<template>
  <StudyPanel :title="t('study.due.title')" :picked="picked === null ? null : texts[picked]" class="due-panel" data-testid="study-due">
    <StudyBars
      v-model:picked="picked"
      class="due"
      :name="t('study.due.title')"
      :bars="bars"
      :texts="texts"
      :axis="[t('study.today.title'), t('study.due.days', { count: 15 }, 15), String(days.length)]"
    />
  </StudyPanel>
</template>

<style scoped>
.due-panel {
  display: flex;
  flex-direction: column;
}

.due-panel > :deep(.panel__body) {
  display: flex;
  flex: 1;
  flex-direction: column;
}

.due {
  --bars-height: 104px;
  --bars-gap: 1.5px;
  flex: 1;
  grid-template-rows: minmax(var(--bars-height), 1fr) auto;
  padding-top: 0;
}

.due :deep(.bars__plot) {
  height: 100%;
  min-height: var(--bars-height);
}

@media (max-width: 640px) {
  .due {
    --bars-height: 120px;
  }
}
</style>
