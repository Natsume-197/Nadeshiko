<script setup lang="ts">
import { OPTION_LIMITS } from '@brigadasos/nadeshiko-shared/studyApi';
import type { StudySettings, StudySettingsPatch } from '~/utils/study';
import { optionsOf } from '~/utils/studyOption';

/** What happens with the words that are forgotten again and again. */
const props = defineProps<{ settings: StudySettings }>();
const emit = defineEmits<{ save: [patch: StudySettingsPatch] }>();

const { t } = useI18n();
const { formatNumber } = useFormat();
const option = optionsOf(props, emit);
const slipAt = option('slipAt');
const slipPause = option('slipPause');
const failsToday = option('failsToday');

const misses = (count: number) =>
  count === 0 ? t('study.settings.never') : t('study.settings.misses', { count: formatNumber(count) }, count);
</script>

<template>
  <StudySettingsList>
    <StudySettingsRow :name="t('study.settings.slipAt')">
      <StudyStepper v-model="slipAt" :label="t('study.settings.slipAt')" :min="0" :max="OPTION_LIMITS.slipAt" :text="misses" data-testid="study-set-slip" />
    </StudySettingsRow>
    <StudySettingsRow v-if="slipAt > 0" of="slipPause" :name="t('study.settings.pauseThen')" :about="t('study.settings.pauseThenAbout')">
      <StudySwitch v-model="slipPause" :label="t('study.settings.pauseThen')" data-testid="study-set-slip-pause" />
    </StudySettingsRow>
    <StudySettingsRow :name="t('study.settings.failsToday')" :about="t('study.settings.failsTodayAbout')">
      <StudyStepper v-model="failsToday" :label="t('study.settings.failsToday')" :min="0" :max="OPTION_LIMITS.failsToday" :text="misses" data-testid="study-set-fails" />
    </StudySettingsRow>
  </StudySettingsList>
</template>
