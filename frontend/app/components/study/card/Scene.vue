<script setup lang="ts">
import { FREE_DAILY_STUDY_SCENES } from '@brigadasos/nadeshiko-shared/smartSearchAccess';
import { sceneResult, shownScene, type StudyCard, type StudySettings, type StudySettingsPatch } from '~/utils/study';
import { optionsOf } from '~/utils/studyOption';

/** Where the picture of the scene goes, and which scene it is. */
const props = defineProps<{ settings: StudySettings; card: StudyCard | null }>();
const emit = defineEmits<{ save: [patch: StudySettingsPatch] }>();

const { t } = useI18n();
const { pictures } = useStudyChoices();
const { choices, done } = useSceneChoices();
const { templateOf } = useCardTemplates();
const { shouldBlur } = useContentRating();
const option = optionsOf(props, emit);
const picture = option('picture');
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

const isOurs = computed(() => templateOf(props.settings.options.template) === null);
/** The one of the card that is there, unless it is one to cover. */
const example = computed(() => {
  const { card } = props;
  if (!card || (!card.own && card.scene && shouldBlur(sceneResult(card.scene).segment.contentRating))) return null;
  return shownScene(card)?.picture ?? null;
});
/** What the front and the answer have with each choice. */
const SIDES = {
  back: ['none', 'shown'],
  front: ['shown', 'shown'],
  covered: ['covered', 'shown'],
  never: ['none', 'none'],
} as const;
</script>

<template>
  <div v-if="isOurs" class="card-choice">
    <h3>{{ t('study.settings.picture') }}</h3>
    <StudyCardTiles v-slot="{ value }" v-model="picture" :options="pictures" :name="t('study.settings.picture')" test-id="study-set-picture">
      <span v-for="(side, i) in SIDES[value]" :key="i" class="half" :class="`is-${side}`">
        <img v-if="example && side !== 'none'" :src="example" alt="" class="ph-no-capture" draggable="false" />
      </span>
    </StudyCardTiles>
  </div>
  <StudySettingsList>
    <StudySettingsRow :name="t('study.card.whichScene')">
      <StudySelect v-model="which" :options="choices" :name="t('study.card.whichScene')" test-id="study-set-scenes" />
      <template v-if="locked" #under>
        <StudyPlusNote :title="t('study.plus.option', { name: locked })" :text="t('study.plus.scenes', { count: FREE_DAILY_STUDY_SCENES })" feature="study_scenes" placement="study_card_scene" apart class="scene-plus" />
      </template>
    </StudySettingsRow>
  </StudySettingsList>
</template>

<style scoped>
.scene-plus {
  margin-block: 6px 4px;
}

.half {
  position: relative;
  width: 100%;
  flex: 1;
  overflow: hidden;
  border-radius: 5px;
  background: color-mix(in srgb, var(--ink) 9%, transparent);
}

/* Without a picture to show, where one would be. */
.half:not(.is-none) {
  background: color-mix(in srgb, var(--study-due) 55%, var(--background));
}

.half img {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.half.is-covered {
  filter: blur(3px) brightness(0.7);
}
</style>
