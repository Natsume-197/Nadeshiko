<script setup lang="ts">
import type { StudySettings, StudySettingsPatch } from '~/utils/study';
import { optionsOf } from '~/utils/studyOption';

/** What the cards show before the answer. */
const props = defineProps<{ settings: StudySettings }>();
const emit = defineEmits<{ save: [patch: StudySettingsPatch] }>();

const { t } = useI18n();
const { fronts, ourFronts, readings } = useStudyChoices();
const { templateOf } = useCardTemplates();
const option = optionsOf(props, emit);
const frontReading = option('frontReading');
const asked = option('front');

/** The designs of the community decide the rest by themselves. */
const isOurs = computed(() => templateOf(props.settings.options.template) === null);
const front = computed({
  get: () => (isOurs.value && asked.value !== 'sentence' ? 'both' : asked.value),
  set: (value) => {
    asked.value = value;
  },
});
</script>

<template>
  <div class="card-choice">
    <h3>{{ t('study.settings.front') }}</h3>
    <StudyCardTiles v-slot="{ value }" v-model="front" :options="isOurs ? ourFronts : fronts" :name="t('study.settings.front')" test-id="study-set-front">
      <b v-if="value !== 'sentence'" lang="ja" class="front-word">言葉</b>
      <span v-if="value !== 'word'" class="front-lines" :class="{ 'is-covered': value === 'hint' }"><i /><i /></span>
    </StudyCardTiles>
  </div>
  <StudySettingsList v-if="isOurs && front !== 'sentence'">
    <StudySettingsRow :name="t('study.settings.frontReading')">
      <StudySelect v-model="frontReading" :options="readings" :name="t('study.settings.frontReading')" test-id="study-set-front-reading" />
    </StudySettingsRow>
  </StudySettingsList>
</template>

<style scoped>
.front-word {
  font-size: 19px;
  font-weight: 600;
  line-height: 1;
  white-space: nowrap;
  color: var(--ink);
}

.front-lines {
  display: grid;
  width: 100%;
  justify-items: center;
  gap: 5px;
}

.front-lines i {
  width: 78%;
  height: 5px;
  border-radius: 3px;
  background: var(--ink-faint);
}

.front-lines i:last-child {
  width: 50%;
}

.front-lines.is-covered {
  filter: blur(2.5px);
}
</style>
