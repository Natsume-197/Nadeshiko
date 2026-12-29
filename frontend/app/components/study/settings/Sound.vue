<script setup lang="ts">
import type { StudySettings, StudySettingsPatch } from '~/utils/study';
import { optionsOf } from '~/utils/studyOption';

/** What sounds by itself with the cards, how fast, and the second cards that are only heard. */
const props = defineProps<{ settings: StudySettings }>();
const emit = defineEmits<{ save: [patch: StudySettingsPatch] }>();

const { t } = useI18n();
const { frontSounds, backSounds, speeds, listenings } = useStudyChoices();
const option = optionsOf(props, emit);
const frontSound = option('frontSound');
const backSound = option('backSound');
const soundSpeed = option('soundSpeed');
const listening = option('listening');
</script>

<template>
  <StudySettingsList>
    <StudySettingsRow :name="t('study.settings.frontSound')">
      <StudySelect v-model="frontSound" :options="frontSounds" :name="t('study.settings.frontSound')" test-id="study-set-front-sound" />
    </StudySettingsRow>
    <StudySettingsRow of="backSound" :name="t('study.settings.withAnswer')">
      <StudySelect v-model="backSound" :options="backSounds" :name="t('study.settings.withAnswer')" test-id="study-set-back-sound" />
    </StudySettingsRow>
    <StudySettingsRow :name="t('study.settings.speed')">
      <StudySelect v-model="soundSpeed" :options="speeds" :name="t('study.settings.speed')" test-id="study-set-speed" />
    </StudySettingsRow>
    <StudySettingsRow :name="t('study.settings.listening')" :about="t('study.settings.listeningAbout')">
      <StudySelect v-model="listening" :options="listenings" :name="t('study.settings.listening')" test-id="study-set-listening" />
    </StudySettingsRow>
  </StudySettingsList>
</template>
