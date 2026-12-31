<script setup lang="ts">
import { OPTION_LIMITS } from '@brigadasos/nadeshiko-shared/studyApi';
import type { StudySettings, StudySettingsPatch } from '~/utils/study';
import { optionsOf } from '~/utils/studyOption';

/** What decides when a word comes back, for whoever wants to change it. */
const props = defineProps<{ settings: StudySettings }>();
const emit = defineEmits<{ save: [patch: StudySettingsPatch]; dates: []; pace: [] }>();

const { t } = useI18n();
const choices = useStudyChoices();
const option = optionsOf(props, emit);
const longestWait = option('longestWait');
const learnAhead = option('learnAhead');

const minutes = (value: number) => (value === 0 ? t('study.settings.never') : choices.unit(value, 'minute', 'short'));
</script>

<template>
  <StudySettingsList>
    <StudySettingsRow :name="t('study.settings.longestWait')" :about="t('study.settings.longestWaitAbout')">
      <StudySelect v-model="longestWait" :options="choices.longestWaits(longestWait)" :name="t('study.settings.longestWait')" test-id="study-set-longest" />
    </StudySettingsRow>
    <StudySettingsRow :name="t('study.settings.learnAhead')" :about="t('study.settings.learnAheadAbout')">
      <StudyStepper v-model="learnAhead" :label="t('study.settings.learnAhead')" :min="0" :max="OPTION_LIMITS.learnAhead" :step="5" :text="minutes" data-testid="study-set-learn-ahead" />
    </StudySettingsRow>
    <StudySettingsRow :name="t('study.memory.numbers')">
      <!-- The usual one, and no other in its place later. -->
      <template v-if="settings.weights" #note>
        <button type="button" class="back" data-testid="study-memory-back" @click="emit('save', { weights: null, options: { autoFit: false } })">{{ t('study.memory.back') }}</button>
      </template>
      <button type="button" class="nd-btn nd-study-btn" data-testid="study-memory-paste" @click="emit('pace')">{{ t('study.memory.paste') }}</button>
    </StudySettingsRow>
    <StudySettingsRow :name="t('study.settings.already')" :about="t('study.settings.alreadyAbout')">
      <button type="button" class="nd-btn nd-study-btn" data-testid="study-dates-open" @click="emit('dates')">{{ t('study.dates.apply') }}</button>
    </StudySettingsRow>
  </StudySettingsList>
</template>

<style scoped>
.back {
  position: relative;
  font-size: 13px;
  font-weight: 400;
  text-align: start;
  text-decoration: underline;
  text-underline-offset: 3px;
}

/* Room for a finger, without pushing the lines apart. */
.back::after {
  position: absolute;
  inset: -8px -10px -14px;
  content: '';
}
</style>
