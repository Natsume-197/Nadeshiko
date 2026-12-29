<script setup lang="ts">
import type { StudyCard, StudySettings, StudySettingsPatch } from '~/utils/study';
import { optionsOf } from '~/utils/studyOption';

/** What the cards show, before the answer and with it. */
const props = defineProps<{ settings: StudySettings; card: StudyCard | null }>();
const emit = defineEmits<{ save: [patch: StudySettingsPatch] }>();

const { t } = useI18n();
const { fronts, ourFronts, readings, pictures } = useStudyChoices();
const { templateOf } = useCardTemplates();
const option = optionsOf(props, emit);
const frontReading = option('frontReading');
const picture = option('picture');
const hideTranslation = option('hideTranslation');
const pitch = option('pitch');
const rank = option('rank');
const kanji = option('kanji');
const standing = option('standing');
const dictionaries = option('dictionaries');

/** The designs of the community decide the rest by themselves. */
const isOurs = computed(() => templateOf(props.settings.options.template) === null);
const asked = option('front');
const front = computed({
  get: () => (isOurs.value && asked.value !== 'sentence' ? 'both' : asked.value),
  set: (value) => {
    asked.value = value;
  },
});
</script>

<template>
  <StudySettingsSample :card="card" :look="settings.options" />
  <StudySettingsList :title="t('study.settings.frontSide')">
    <StudySettingsRow of="front" :name="t('study.settings.front')">
      <StudySelect v-model="front" :options="isOurs ? ourFronts : fronts" :name="t('study.settings.front')" test-id="study-set-front" />
    </StudySettingsRow>
    <StudySettingsRow v-if="isOurs && front !== 'sentence'" :name="t('study.settings.frontReading')">
      <StudySelect v-model="frontReading" :options="readings" :name="t('study.settings.frontReading')" test-id="study-set-front-reading" />
    </StudySettingsRow>
  </StudySettingsList>
  <StudySettingsList :title="t('study.settings.answerSide')">
    <StudySettingsRow v-if="isOurs" of="picture" :name="t('study.settings.picture')">
      <StudySelect v-model="picture" :options="pictures" :name="t('study.settings.picture')" test-id="study-set-picture" />
    </StudySettingsRow>
    <StudySettingsRow of="hideTranslation" :name="t('study.settings.hideTranslation')">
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
  <StudySettingsDictionaries v-model="dictionaries" />
</template>
