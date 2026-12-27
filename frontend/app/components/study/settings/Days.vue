<script setup lang="ts">
import type { StudySettings, StudySettingsPatch } from '~/utils/study';
import { optionsOf } from '~/utils/studyOption';
import { formatStudyDay } from '~/utils/studyWorkload';

/** How much each day of the week can have, and what is done with the reviews that are already on it. */
const props = defineProps<{ settings: StudySettings; study: ReturnType<typeof useStudy> }>();
const emit = defineEmits<{ save: [patch: StudySettingsPatch]; dates: [] }>();

const { t, locale } = useI18n();
const weekdayLoad = optionsOf(props, emit)('weekdayLoad');

/** From a normal day to one of rest, as each press goes through them. */
const LOADS = [
  { load: 1, name: 'loadNormal', share: '100%' },
  { load: 0.5, name: 'loadLight', share: '45%' },
  { load: 0, name: 'loadNone', share: '0%' },
] as const;
const stepOf = (load: number) => (load >= 1 ? 0 : load > 0 ? 1 : 2);

const WEEK = [1, 2, 3, 4, 5, 6, 0];
/** A Sunday, which is where they begin to be counted. */
const SUNDAY = Date.UTC(2026, 0, 4);
const days = computed(() => {
  const names = (weekday: 'short' | 'long') => new Intl.DateTimeFormat(locale.value, { weekday, timeZone: 'UTC' });
  const [short, long] = [names('short'), names('long')];
  return WEEK.map((day) => {
    const at = SUNDAY + day * 86_400_000;
    const { name, share } = LOADS[stepOf(weekdayLoad.value[day] ?? 1)] ?? LOADS[0];
    return { day, name: short.format(at), whole: long.format(at), state: t(`study.settings.${name}`), share };
  });
});
function change(day: number) {
  const next = (step: number) => weekdayLoad.value.map((load, i) => (i === day ? (LOADS[step % LOADS.length]?.load ?? 1) : load));
  const step = stepOf(weekdayLoad.value[day] ?? 1) + 1;
  // They cannot all be of rest: the last one that is not goes on to a normal day.
  const wanted = next(step);
  weekdayLoad.value = wanted.some((load) => load > 0) ? wanted : next(step + 1);
}

const { paces, busy, choose } = useCatchUpPaces(props.study, { onlyLooks: true });
const catchUp = computed(() => props.settings.options.catchUp);
const items = usePaceItems(
  () => paces.value,
  () => catchUp.value?.perDay,
);
const pile = computed(() => {
  const doneBy = paces.value.find(({ perDay }) => perDay === catchUp.value?.perDay)?.doneBy;
  if (doneBy) return t('study.catchUp.doneBy', { date: formatStudyDay(doneBy, locale.value) });
  return t(items.value.length > 0 ? 'study.settings.tooManyAbout' : 'study.settings.tooManyNone');
});
</script>

<template>
  <div class="days" data-testid="study-set-days">
    <button v-for="{ day, name, whole, state, share } in days" :key="day" type="button" :aria-label="`${whole}: ${state}`" :data-testid="`study-set-day-${day}`" @click="change(day)">
      <i aria-hidden="true"><i :style="{ height: share }" /></i>
      <span>{{ name }}</span>
      <small>{{ state }}</small>
    </button>
  </div>
  <StudySettingsList>
    <StudySettingsRow :name="t('study.settings.already')" :about="t('study.settings.alreadyDays')">
      <button type="button" class="nd-btn nd-study-btn" data-testid="study-dates-open" @click="emit('dates')">{{ t('study.dates.apply') }}</button>
    </StudySettingsRow>
    <StudySettingsRow :name="t('study.settings.tooMany')" :about="pile">
      <StudyMoreMenu id="nd-study-spread" :label="t('study.settings.tooMany')" button-class="nd-btn nd-study-btn" width="min-w-64" test-id="study-spread" :disabled="busy || items.length === 0">
        <template #button>{{ t(catchUp ? 'study.today.change' : 'study.settings.spread') }}</template>
        <StudyMenuItem v-for="item in items" :key="item.id" :text="item.text" :about="item.about" :data-testid="`study-${item.id}`" @click="choose(item.perDay)" />
      </StudyMoreMenu>
    </StudySettingsRow>
  </StudySettingsList>
</template>

<style scoped>
.days {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  gap: 8px;
  margin-bottom: 8px;
}

.days button {
  display: grid;
  min-width: 0;
  justify-items: center;
  gap: 2px;
  padding: 10px 0 8px;
  border: 1px solid var(--line);
  border-radius: 8px;
}

.days button:hover {
  background: var(--surface-hover);
}

.days button > i {
  display: flex;
  width: 18px;
  height: 36px;
  align-items: flex-end;
  margin-bottom: 6px;
  overflow: hidden;
  border-radius: 4px;
  background: var(--study-track);
}

.days i > i {
  width: 100%;
  background: var(--study-due);
  transition: height 200ms ease;
}

.days span {
  font-size: 13px;
  font-weight: 600;
  line-height: 20px;
}

.days small {
  max-width: 100%;
  overflow: hidden;
  font-size: 12px;
  line-height: 16px;
  text-overflow: ellipsis;
  color: var(--ink-muted);
}

@media (prefers-reduced-motion: reduce) {
  .days i > i {
    transition: none;
  }
}

@media (max-width: 640px) {
  .days {
    gap: 4px;
  }

  .days button {
    padding: 8px 0 6px;
  }

  .days small {
    font-size: 11px;
  }
}

@media (max-width: 359px) {
  .days small {
    font-size: 10px;
    letter-spacing: -0.02em;
  }
}
</style>
