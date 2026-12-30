<script setup lang="ts">
import type { StudySettings, StudySettingsPatch } from '~/utils/study';
import { optionsOf } from '~/utils/studyOption';

/** What the cards say with the answer. */
const props = defineProps<{ settings: StudySettings; stays?: boolean }>();
const emit = defineEmits<{ save: [patch: StudySettingsPatch] }>();

const { t } = useI18n();
const { templateOf } = useCardTemplates();
const option = optionsOf(props, emit);
const hideTranslation = option('hideTranslation');
const pitch = option('pitch');
const rank = option('rank');
const kanji = option('kanji');
const standing = option('standing');
const dictionaries = option('dictionaries');

/** The designs of the community decide the rest by themselves. */
const isOurs = computed(() => templateOf(props.settings.options.template) === null);
</script>

<template>
  <StudySettingsList>
    <StudySettingsRow :name="t('study.settings.hideTranslation')">
      <StudySwitch v-model="hideTranslation" :label="t('study.settings.hideTranslation')" data-testid="study-set-translation" />
    </StudySettingsRow>
    <template v-if="isOurs">
      <StudySettingsRow :name="t('tokenTooltip.pitchAccent')">
        <StudySwitch v-model="pitch" :label="t('tokenTooltip.pitchAccent')" data-testid="study-set-pitch" />
      </StudySettingsRow>
      <StudySettingsRow :name="t('study.settings.rank')">
        <StudySwitch v-model="rank" :label="t('study.settings.rank')" data-testid="study-set-rank" />
      </StudySettingsRow>
      <StudySettingsRow :name="t('study.settings.kanji')">
        <StudySwitch v-model="kanji" :label="t('study.settings.kanji')" data-testid="study-set-kanji" />
      </StudySettingsRow>
      <StudySettingsRow :name="t('study.settings.standing')" :about="t('study.settings.standingAbout')">
        <StudySwitch v-model="standing" :label="t('study.settings.standing')" data-testid="study-set-standing" />
      </StudySettingsRow>
    </template>
  </StudySettingsList>
  <StudySettingsDictionaries v-model="dictionaries" :stays="stays" />
</template>
