<script setup lang="ts">
import type { StudySettings, StudySettingsPatch } from '~/utils/study';
import { optionsOf } from '~/utils/studyOption';

/** What sounds by itself with the cards, and how fast. */
const props = defineProps<{ settings: StudySettings }>();
const emit = defineEmits<{ save: [patch: StudySettingsPatch] }>();

const { t } = useI18n();
const { frontSounds, backSounds, speeds } = useStudyChoices();
const option = optionsOf(props, emit);
const frontSound = option('frontSound');
const backSound = option('backSound');
const soundSpeed = option('soundSpeed');
</script>

<template>
  <StudySettingsList>
    <StudySettingsRow :name="t('study.settings.frontSound')">
      <StudySelect v-model="frontSound" :options="frontSounds" :name="t('study.settings.frontSound')" test-id="study-set-front-sound" />
    </StudySettingsRow>
    <StudySettingsRow :name="t('study.settings.withAnswer')">
      <StudySelect v-model="backSound" :options="backSounds" :name="t('study.settings.withAnswer')" test-id="study-set-back-sound" />
    </StudySettingsRow>
    <StudySettingsRow :name="t('study.settings.speed')">
      <StudySelect v-model="soundSpeed" :options="speeds" :name="t('study.settings.speed')" test-id="study-set-speed" />
    </StudySettingsRow>
  </StudySettingsList>
</template>
