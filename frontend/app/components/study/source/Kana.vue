<script setup lang="ts">
import type { SourceName } from '~/utils/study';

/** The only thing to choose of a course of kana: whether its kana are written by hand too. */
const props = defineProps<{ source: SourceName }>();
const emit = defineEmits<{ write: [isOn: boolean] }>();
const { t } = useI18n();
const writes = computed({
  get: () => props.source.kanji?.skill !== 'recognition',
  set: (value) => emit('write', value),
});
</script>

<template>
  <StudyGroup :title="t('study.new.ways.kana')">
    <StudyLine :name="t('study.kana.write')" :about="t('study.kana.writeAbout')">
      <StudySwitch v-model="writes" :label="t('study.kana.write')" data-testid="study-kana-write" />
    </StudyLine>
  </StudyGroup>
</template>
