<script setup lang="ts">
import { OPTION_LIMITS } from '@brigadasos/nadeshiko-shared/studyApi';
import type { StudySettings, StudySettingsPatch } from '~/utils/study';
import { optionsOf } from '~/utils/studyOption';

/** When a review stops for a rest, and what it does with a card that nobody answers. */
const props = defineProps<{ settings: StudySettings }>();
const emit = defineEmits<{ save: [patch: StudySettingsPatch]; rounds: [] }>();

const { t } = useI18n();
const { formatNumber } = useFormat();
const { unit } = useStudyChoices();
const option = optionsOf(props, emit);
const restEvery = option('restEvery');
const showAfter = option('showAfter');
const failUnshown = option('failUnshown');
const failAfter = option('failAfter');

const cards = (count: number) =>
  count === 0 ? t('study.settings.never') : t('study.rounds.waiting', { count: formatNumber(count) }, count);
const seconds = (value: number) => (value === 0 ? t('study.settings.never') : unit(value, 'second', 'short'));
</script>

<template>
  <StudySettingsList>
    <StudySettingsRow :name="t('study.settings.restEvery')">
      <StudyStepper v-model="restEvery" :label="t('study.settings.restEvery')" :min="0" :max="OPTION_LIMITS.restEvery" :step="25" :text="cards" data-testid="study-set-rest" />
    </StudySettingsRow>
    <StudySettingsRow :name="t('study.rounds.offer')" :about="t('study.rounds.offerAbout')">
      <button type="button" class="nd-btn nd-study-btn" data-testid="study-rounds-offer" @click="emit('rounds')">{{ t('study.rounds.setUp') }}</button>
    </StudySettingsRow>
  </StudySettingsList>
  <StudySettingsList :title="t('study.settings.unanswered')">
    <StudySettingsRow :name="t('study.settings.showAfter')">
      <StudyStepper v-model="showAfter" :label="t('study.settings.showAfter')" :min="0" :max="OPTION_LIMITS.showAfter" :step="5" :text="seconds" data-testid="study-set-show-after" />
    </StudySettingsRow>
    <StudySettingsRow v-if="showAfter > 0" :name="t('study.settings.failUnshown')">
      <StudySwitch v-model="failUnshown" :label="t('study.settings.failUnshown')" data-testid="study-set-fail-unshown" />
    </StudySettingsRow>
    <StudySettingsRow :name="t('study.settings.failAfter')" :about="t('study.settings.failAfterAbout')">
      <StudyStepper v-model="failAfter" :label="t('study.settings.failAfter')" :min="0" :max="OPTION_LIMITS.failAfter" :step="5" :text="seconds" data-testid="study-set-fail-after" />
    </StudySettingsRow>
  </StudySettingsList>
</template>
