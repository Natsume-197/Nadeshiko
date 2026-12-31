<script setup lang="ts">
import { ANSWERS_TO_FIT } from '@brigadasos/nadeshiko-shared/studyApi';
import type { StudySettings, StudySettingsPatch } from '~/utils/study';
import { optionsOf } from '~/utils/studyOption';

/** Dates that fit their own memory: whether they follow it by themselves, where the pace they have comes from, and having
 * it worked out now. */
const props = defineProps<{ settings: StudySettings; memory: ReturnType<typeof useStudyMemory> }>();
const emit = defineEmits<{ save: [patch: StudySettingsPatch] }>();

const { t } = useI18n();
const { formatDate, formatNumber } = useFormat();
const autoFit = optionsOf(props, emit)('autoFit');

const answers = computed(() => props.memory.answers.value);
const isWorking = computed(() => props.memory.working.value);

const state = computed(() => {
  if (isWorking.value) return t('study.memory.working');
  const { weights, weightsFrom, weightsAt, weightsReviews, weightsLookedAt } = props.settings;
  const count = formatNumber(weightsReviews);
  const isChecked = (weightsLookedAt ?? 0) > (weightsAt ?? 0);
  const from = weights && !isChecked ? t(`study.memory.${weightsFrom}`, { date: formatDate(weightsAt), count }) : '';
  if (answers.value === null) return from;
  const so = { count: formatNumber(answers.value), needed: formatNumber(ANSWERS_TO_FIT) };
  // Why the button is locked goes before everything else.
  if (answers.value < ANSWERS_TO_FIT) return [from, t('study.memory.few', so)].filter(Boolean).join(' · ');
  return from || t(isChecked ? 'study.memory.checked' : 'study.memory.answers', isChecked ? { count } : so);
});

const line = useTemplateRef('line');
function workOut() {
  // The button is locked meanwhile, and lets go of whoever is on it.
  line.value?.focus();
  void props.memory.workOut();
}
</script>

<template>
  <StudySettingsRow :name="t('study.memory.name')" class="memory">
    <template #note>
      <small ref="line" role="status" tabindex="-1" data-testid="study-memory-state">{{ state }}</small>
    </template>
    <button type="button" class="nd-btn nd-study-btn" :disabled="isWorking || (answers ?? 0) < ANSWERS_TO_FIT" data-testid="study-memory-now" @click="workOut">
      {{ t('study.memory.now') }}
    </button>
    <StudySwitch v-model="autoFit" :label="t('study.memory.name')" data-testid="study-set-memory" />
  </StudySettingsRow>
</template>

<style scoped>
.memory small {
  /* Before it is known. */
  min-height: 1.45em;
  outline: none;
}

.memory .nd-btn {
  flex-shrink: 0;
  margin-inline-start: auto;
}

@media (max-width: 640px) {
  /* The name and the switch fill the line, and the button goes under them. */
  .memory :deep(.study-line__row) {
    flex-wrap: wrap;
    row-gap: 10px;
  }

  .memory :deep(.study-line__name) {
    flex-basis: calc(100% - 52px);
  }

  .memory .nd-btn {
    order: 1;
    margin-inline-start: 0;
  }
}
</style>
