<script setup lang="ts">
import { ankiSize, type StudyFile } from '~/composables/useStudyExport';
import { roundBytes } from '~/utils/formatBytes';

/** Bringing cards from somewhere else, and taking everything away: a deck for Anki, a spreadsheet and a backup. And clearing
 * the history. */
const props = defineProps<{
  /** Words with a card. */
  cards: number;
  /** They have a history to clear. */
  studied: boolean;
  /** Their cards show what they brought from Anki. */
  own: boolean;
  /** Of the page, for a file to go on being made when the window closes. */
  files: ReturnType<typeof useStudyExport>;
}>();
const emit = defineEmits<{ history: [] }>();

const KINDS: StudyFile[] = ['anki', 'csv', 'json'];

const { t, locale } = useI18n();
const { formatNumber } = useFormat();
const localePath = useLocalePath();
const { offered } = useCardTemplates();
const { here, load } = useStudyFiles();
onMounted(() => void load());
const { working, ready, failed, words, total, missing, left, save, cancel } = props.files;

const size = computed(() => {
  const { bytes, files } = ankiSize(props.cards, (props.own && here.value?.bytes) || 0);
  const weight = roundBytes(bytes, locale.value);
  const text = files > 1 ? t('study.export.sizeFiles', { size: weight, count: files }, files) : t('study.export.size', { size: weight });
  // The number and its unit stay on one line.
  return text.replaceAll(' ', '\u00a0');
});
const about = (kind: StudyFile) =>
  kind === 'anki' && props.cards > 0 ? `${t('study.export.ankiAbout')} · ${size.value}` : t(`study.export.${kind}About`);
/** What goes into it: with none of a word there is no deck. */
const hasDeck = computed(() => left.value === 0 || left.value < words.value);
const progress = computed(() => t('study.export.progress', { done: formatNumber(words.value), total: formatNumber(total.value) }));
</script>

<template>
  <StudySettingsList>
    <StudyLine :name="t('study.import.title')" :about="t('study.import.link.about')">
      <NuxtLink :to="localePath('/study/import')" class="nd-btn nd-study-btn" data-testid="study-import-link">{{ t('study.import.link.open') }}</NuxtLink>
    </StudyLine>
    <StudyLine v-for="kind in KINDS" :key="kind" :name="t(`study.export.${kind}`)" :about="about(kind)">
      <button v-if="working === kind" type="button" class="nd-btn nd-study-btn" data-testid="study-export-cancel" @click="cancel">{{ t('study.edit.cancel') }}</button>
      <button v-else type="button" class="nd-btn nd-study-btn" :disabled="working !== null || cards === 0" :data-testid="`study-export-${kind}`" @click="save(kind)">{{ t('study.export.download') }}</button>
      <template #under>
        <div class="data__state" role="status">
          <template v-if="working === kind">
            <progress class="nd-progress data__bar" :value="words" :max="Math.max(total, 1)" :aria-label="progress" />
            <p>{{ progress }} · {{ t('study.export.stay') }}</p>
          </template>
          <p v-else-if="failed === kind">{{ t('study.export.failed') }}</p>
          <template v-else-if="ready === kind">
            <p v-if="kind !== 'anki'" data-testid="study-export-ready">{{ t('study.export.ready') }}</p>
            <p v-else-if="hasDeck" data-testid="study-export-ready">{{ t('study.export.ankiReady') }}</p>
            <p v-if="kind === 'anki' && hasDeck && offered.length > 0">{{ t('study.export.ankiDesign') }}</p>
            <p v-if="left > 0" data-testid="study-export-left">{{ t('study.export.left', { count: formatNumber(left) }, left) }}</p>
            <p v-if="missing > 0">{{ t('study.export.missing', { count: formatNumber(missing) }, missing) }}</p>
          </template>
        </div>
      </template>
    </StudyLine>
    <StudyLine :name="t('study.history.title')" :about="t('study.history.about')">
      <button type="button" class="nd-btn nd-study-btn" :disabled="!studied" data-testid="study-history" @click="emit('history')">{{ t('study.history.clear') }}</button>
    </StudyLine>
  </StudySettingsList>
</template>

<style scoped>
.data__state {
  display: grid;
  gap: 6px;
  font-size: 13px;
  line-height: 1.5;
}

.data__state:not(:empty) {
  padding: 4px 0 6px;
}

.data__bar {
  width: 100%;
}
</style>
