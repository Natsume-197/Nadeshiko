<script setup lang="ts">
import { readPasted, readTextFile } from '~/utils/studyText/file';
import type { SourceName } from '~/utils/study';

/** A text of the reader's to study the words of: what they paste, or a file. It goes on by itself once its words are
 * found. */
const pasted = defineModel<string>({ required: true });
const emit = defineEmits<{ ready: [source: SourceName] }>();

const { t } = useI18n();
const { stage, problem, text, sent, id, open, send, clear } = useStudyText();

const share = computed(() => (text.value ? Math.round((100 * sent.value) / text.value.sentences.length) : 0));
watch(stage, (now) => {
  if (now === 'ready' && id.value !== null) emit('ready', { text: { id: id.value, name: text.value?.name ?? '' } });
});
defineExpose({
  /** Finds the words of what they pasted. */
  read: () => void open(() => readPasted(pasted.value)),
  isBusy: computed(() => stage.value !== 'choosing'),
});
</script>

<template>
  <div v-if="stage === 'choosing'" class="new-text">
    <textarea
      v-model="pasted"
      class="nd-input ph-no-capture new-text__paste"
      lang="ja"
      spellcheck="false"
      :aria-label="t('study.text.paste')"
      :placeholder="t('study.text.paste')"
      data-testid="study-text-paste"
    />
    <StudyNewDrop :title="t('study.text.file')" :about="t('study.text.kinds')" test-id="study-text-file" @file="open(() => readTextFile($event))" />
    <p v-if="problem" role="alert" class="new-text__problem" data-testid="study-text-problem">{{ t(`study.text.problem.${problem}`) }}</p>
  </div>
  <div v-else class="new-text__state">
    <p class="ph-no-capture" lang="ja">{{ text?.name }}</p>
    <div role="progressbar" :aria-label="t('study.text.reading')" :aria-valuenow="share" aria-valuemin="0" aria-valuemax="100" class="new-text__bar"><i :style="{ width: `${share}%` }" /></div>
    <small role="status" data-testid="study-text-state">{{ t(stage === 'stopped' ? 'study.text.stopped' : 'study.text.reading') }}</small>
    <div class="new-text__what">
      <button v-if="stage === 'stopped'" type="button" class="nd-btn" data-testid="study-text-go-on" @click="send">{{ t('study.text.goOn') }}</button>
      <button type="button" class="nd-btn" data-testid="study-text-another" @click="clear">{{ t('study.edit.cancel') }}</button>
    </div>
  </div>
</template>

<style scoped>
.new-text {
  display: grid;
  height: 100%;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16px;
}

.new-text__paste {
  height: 100%;
  min-height: 220px;
  padding: 16px;
  font-size: 16px;
  line-height: 1.7;
  resize: none;
}

.new-text__problem {
  grid-column: 1 / -1;
  color: var(--danger);
}

.new-text__state {
  display: grid;
  max-width: 420px;
  height: 100%;
  align-content: center;
  gap: 12px;
  margin-inline: auto;
  text-align: center;
}

.new-text__state p {
  font-size: 16px;
  font-weight: 600;
  overflow-wrap: anywhere;
}

.new-text__state small {
  font-size: 14px;
  color: var(--ink-muted);
}

.new-text__bar {
  height: 6px;
  overflow: hidden;
  border-radius: 3px;
  background: var(--study-track);
}

.new-text__bar i {
  display: block;
  height: 100%;
  background: var(--study-due);
  transition: width 200ms ease;
}

.new-text__what {
  display: flex;
  justify-content: center;
  gap: 8px;
}

@media (max-width: 640px) {
  .new-text {
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: minmax(220px, 40dvh) auto;
  }

  .new-text__paste {
    border-color: transparent;
    border-radius: 16px;
    background: var(--study-panel);
  }

  .new-text__state {
    min-height: 280px;
  }
}
</style>
