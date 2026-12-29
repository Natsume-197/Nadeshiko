<script setup lang="ts">
import { CARD_TEMPLATES } from '#shared/utils/cardTemplates';
import { OUR_DESIGN } from '~/composables/useStudyChoices';
import { CARD_WIDTHS } from '~/composables/useStudyView';
import type { StudyCard, StudySettings, StudySettingsPatch } from '~/utils/study';
import { optionsOf } from '~/utils/studyOption';

/** How the cards look: their design, and how big all of it is. */
const props = defineProps<{ settings: StudySettings; card: StudyCard | null }>();
const emit = defineEmits<{ save: [patch: StudySettingsPatch] }>();

const { t } = useI18n();
const { designs, textSizes } = useStudyChoices();
const { templateOf, folder } = useCardTemplates();
const { isRoomy } = useStudyDevice();
/** These are the device's, and not the account's. */
const { width, compact } = useStudyView();
const option = optionsOf(props, emit);
const textSize = option('textSize');
const chosen = option('template');

const template = computed(() => templateOf(chosen.value));
/** One that is not offered any more goes as ours. */
const design = computed({
  get: () => template.value ?? OUR_DESIGN,
  set: (value: string) => {
    chosen.value = value;
  },
});
const credit = computed(
  () => template.value && { ...CARD_TEMPLATES[template.value], terms: `${folder(template.value)}LICENSE.txt` },
);
const WIDTH_NAMES = { narrow: 'widthNarrow', normal: 'widthNormal', wide: 'widthWide', full: 'widthFull' } as const;
const widths = computed(() => CARD_WIDTHS.map((value) => ({ value, label: t(`study.settings.${WIDTH_NAMES[value]}`) })));
</script>

<template>
  <StudySettingsSample :card="card" :look="settings.options" />
  <StudySettingsList>
    <StudySettingsRow v-if="designs.length > 1" of="template" :name="t('study.settings.design')">
      <template v-if="credit" #note>
        <small class="credit" data-testid="study-design-credit">
          <i18n-t keypath="study.settings.designCredit" tag="span" scope="global">
            <template #name>{{ credit.name }}</template>
            <template #version>{{ credit.version }}</template>
            <template #license><a :href="credit.terms" target="_blank" rel="noopener noreferrer" data-testid="study-design-license">{{ credit.license }}</a></template>
          </i18n-t>{{ ' ' }}<a :href="credit.project" target="_blank" rel="noopener noreferrer">{{ t('study.settings.designProject') }}</a>
        </small>
      </template>
      <StudySelect v-model="design" :options="designs" :name="t('study.settings.design')" test-id="study-set-design" />
    </StudySettingsRow>
    <StudySettingsRow :name="t('study.settings.textSize')">
      <StudySelect v-model="textSize" :options="textSizes" :name="t('study.settings.textSize')" test-id="study-set-text" />
    </StudySettingsRow>
    <StudySettingsRow v-if="isRoomy" :name="t('study.settings.width')" :about="t('study.settings.onlyHere')">
      <StudySelect v-model="width" :options="widths" :name="t('study.settings.width')" test-id="study-set-width" />
    </StudySettingsRow>
    <StudySettingsRow :name="t('study.settings.compact')" :about="t('study.settings.onlyHere')">
      <StudySwitch v-model="compact" :label="t('study.settings.compact')" data-testid="study-set-compact" />
    </StudySettingsRow>
  </StudySettingsList>
</template>

<style scoped>
.credit a {
  color: var(--ink);
  text-decoration: underline;
  text-underline-offset: 3px;
}
</style>
