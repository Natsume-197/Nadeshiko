<script setup lang="ts">
import type { StudyCard, StudyOptions } from '~/utils/study';
import type { CardPart } from '~/utils/studyCardParts';

/** One of the reader's own cards as it will be on this device, one side at a time. */
const props = defineProps<{
  /** Null while it is on its way. */
  card: StudyCard | null;
  look: StudyOptions;
  /** The page of the settings that is open, which may be about one of the sides. */
  part?: CardPart | null;
}>();

const { t } = useI18n();
const { templateOf } = useCardTemplates();
const template = computed(() => templateOf(props.look.template));
/** The design could not be drawn: until it can, their cards are ours. */
const isFailed = ref(false);
watch(template, () => {
  isFailed.value = false;
});
const sides = computed(() => [
  { value: 'front' as const, label: t('study.settings.frontSide') },
  { value: 'answer' as const, label: t('study.settings.answerSide') },
]);
const side = ref<'front' | 'answer'>('answer');
watch(
  () => props.part,
  (part) => {
    if (part === 'front' || part === 'answer') side.value = part;
  },
  { immediate: true },
);
</script>

<template>
  <div class="sample" data-testid="study-sample">
    <StudySegments v-model="side" :options="sides" :label="t('study.settings.sampleSide')" test-id="study-sample-side" class="sample__which" />
    <div class="sample__card">
      <!-- Both are drawn, so that changing to the other shows it at once. -->
      <template v-if="card">
        <div v-for="{ value, label } in sides" :key="value" class="sample__side" :class="{ 'is-on': value === side }" :inert="value !== side || undefined">
          <StudySettingsSampleFrame v-if="template && !isFailed" :template="template" :card="card" :look="look" :back="value === 'answer'" :label="label" @failed="isFailed = true" />
          <StudySettingsSampleSide v-else :card="card" :look="look" :back="value === 'answer'" />
        </div>
      </template>
    </div>
    <p v-if="isFailed" class="sample__failed" role="status">{{ t('study.settings.designFailed') }}</p>
  </div>
</template>

<style scoped>
.sample {
  display: grid;
  gap: 12px;
  padding-bottom: 20px;
  border-bottom: 1px solid var(--study-line);
}

@media (min-width: 641px) {
  .sample__which {
    justify-self: start;
  }
}

.sample__card {
  position: relative;
  overflow: hidden;
  height: clamp(280px, 100dvh - 480px, 400px);
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--background);
  container-type: size;
}

.sample__side {
  position: absolute;
  display: grid;
  inset: 0;
  opacity: 0;
}

.sample__side.is-on {
  z-index: 1;
  opacity: 1;
}

.sample__failed {
  font-size: 13px;
  line-height: 20px;
  color: var(--ink-muted);
}
</style>
