<script setup lang="ts">
import { FREE_DAILY_STUDY_SCENES } from '@brigadasos/nadeshiko-shared/smartSearchAccess';
import type { StudySettings, StudySettingsPatch } from '~/utils/study';
import { optionsOf } from '~/utils/studyOption';

/** Which scene the cards show. */
const props = defineProps<{ settings: StudySettings }>();
const emit = defineEmits<{ save: [patch: StudySettingsPatch] }>();

const { t } = useI18n();
const { choices, done } = useSceneChoices();
const option = optionsOf(props, emit);
const chosen = option('scenes');
/** The one of Plus was pressed without it: a box under the menu says so, and nothing changes. */
const locked = ref<string | null>(null);
const which = computed({
  get: () => done(chosen.value),
  set: (value) => {
    const choice = choices.value.find((one) => one.value === value);
    locked.value = choice?.plus ? choice.label : null;
    if (!choice?.plus && value !== done(chosen.value)) chosen.value = value;
  },
});
</script>

<template>
  <StudySettingsRow :name="t('study.settings.scenes')">
    <StudySelect v-model="which" :options="choices" :name="t('study.settings.scenes')" test-id="study-set-scenes" />
    <template v-if="locked" #under>
      <StudyPlusNote :title="t('study.plus.option', { name: locked })" :text="t('study.plus.scenes', { count: FREE_DAILY_STUDY_SCENES })" feature="study_scenes" placement="study_settings_scene" class="scene-plus" />
    </template>
  </StudySettingsRow>
</template>

<style scoped>
.scene-plus {
  margin-block: 6px 4px;
}
</style>
