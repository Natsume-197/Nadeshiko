<script setup lang="ts">
import { mdiFire } from '@mdi/js';
import { historyOf } from '~/utils/studyHistory';
import { dayNames, mondayOf, type StudyCalendar } from '~/utils/studyStats';

/** The days that the reader studied: how many cards in each one, and how many days in a row they go. */
const props = defineProps<{
  calendar: StudyCalendar;
  /** It has the whole row, where a year fits. */
  wide?: boolean;
}>();

const { t, locale } = useI18n();
const { formatNumber } = useFormat();
const router = useRouter();
const localePath = useLocalePath();
const isPhone = usePhone();

/** Width of one week column (13px square + 3px gap) so cells stay crisp as the panel widens. */
const WEEK_STEP_PX = 16;
const wrap = useTemplateRef<HTMLElement>('wrap');
const fitted = ref<number | null>(null);
const fit = (width: number) => {
  fitted.value = width > 0 ? Math.min(53, Math.max(26, Math.floor((width + 3) / WEEK_STEP_PX))) : null;
};
let observer: ResizeObserver | null = null;
onMounted(() => {
  const el = wrap.value;
  if (!el) return;
  fit(el.clientWidth);
  if (typeof ResizeObserver === 'undefined') return;
  observer = new ResizeObserver((entries) => {
    const width = entries[0]?.contentRect.width ?? el.clientWidth;
    fit(width);
  });
  observer.observe(el);
});
onBeforeUnmount(() => observer?.disconnect());

const weeks = computed(() => (isPhone.value ? 20 : props.wide ? 53 : (fitted.value ?? 26)));
const today = computed(() => props.calendar.day);
const picked = ref<number | null>(null);
const text = computed(() => {
  const day = Math.min(picked.value ?? today.value, today.value);
  const count = props.calendar.days.find(([one]) => one === day)?.[1] ?? 0;
  const name = day === today.value ? t('study.today.title') : dayNames(locale.value).long(day);
  return `${name} · ${t('study.cards.count', { count: formatNumber(count) }, count)}`;
});
</script>

<template>
  <StudyPanel :picked="picked === null ? null : text" data-testid="study-days">
    <template #name>
      <h2 class="days__streak" :class="{ 'is-out': calendar.streak === 0 }">
        <UiBaseIcon :path="mdiFire" w="w-5" h="h-5" :size="20" />
        <i18n-t keypath="study.days.inARow" :plural="calendar.streak" tag="span" scope="global">
          <template #count><b>{{ formatNumber(calendar.streak) }}</b></template>
        </i18n-t>
      </h2>
    </template>
    <div ref="wrap">
      <StudyHeat
        v-model:picked="picked"
        :name="t('study.days.title')"
        :text="text"
        :days="calendar.days"
        :first="mondayOf(today) - (weeks - 1) * 7"
        :weeks="weeks"
        :today="today"
        @open="router.push(localePath(historyOf({ day: $event })))"
      />
    </div>
  </StudyPanel>
</template>

<style scoped>
.days__streak {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  font-weight: 400;
  line-height: 24px;
  white-space: nowrap;
  color: var(--ink-muted);
}

.days__streak > :first-child {
  color: var(--accent);
}

.days__streak.is-out > :first-child {
  color: var(--ink-faint);
}

.days__streak b {
  margin-inline-end: 2px;
  font-size: 16px;
  font-weight: 600;
  color: var(--ink);
}
</style>
