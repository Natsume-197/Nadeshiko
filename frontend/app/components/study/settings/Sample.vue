<script setup lang="ts">
import type { StudyCard, StudyOptions } from '~/utils/study';

/** One of the reader's own cards as it will be, on both sides. */
const props = defineProps<{
  /** Null while it is on its way. */
  card: StudyCard | null;
  look: StudyOptions;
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
  { id: 'front', back: false, name: t('study.settings.frontSide') },
  { id: 'answer', back: true, name: t('study.settings.answerSide') },
]);
</script>

<template>
  <div class="sample" data-testid="study-sample">
    <figure v-for="{ id, back, name } in sides" :key="id">
      <figcaption>{{ name }}</figcaption>
      <div class="sample__card">
        <template v-if="card">
          <StudySettingsSampleFrame v-if="template && !isFailed" :template="template" :card="card" :look="look" :back="back" :label="name" @failed="isFailed = true" />
          <StudySettingsSampleSide v-else :card="card" :look="look" :back="back" />
        </template>
      </div>
    </figure>
    <p v-if="isFailed" class="sample__failed" role="status">{{ t('study.settings.designFailed') }}</p>
  </div>
</template>

<style scoped>
.sample {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16px;
  margin-top: -8px;
  padding-bottom: 20px;
  border-bottom: 1px solid var(--study-line);
}

.sample figure {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 8px;
}

.sample figcaption {
  font-size: 13px;
  line-height: 20px;
  color: var(--ink-muted);
}

.sample__card {
  position: relative;
  display: grid;
  min-height: 300px;
  flex: 1;
  overflow: hidden;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--background);
}

.sample__failed {
  grid-column: 1 / -1;
  font-size: 13px;
  line-height: 20px;
  color: var(--ink-muted);
}

@media (max-width: 640px) {
  .sample {
    gap: 8px;
    margin-top: 0;
  }

  .sample__card {
    min-height: 252px;
  }
}
</style>
