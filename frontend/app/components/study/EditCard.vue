<script setup lang="ts">
import type { StudyCard } from '~/utils/study';

/** What the reader can change on a card: their own meaning, a note, and whether it always shows this scene. */
const props = defineProps<{
  open: boolean;
  card: StudyCard | null;
  saving: boolean;
  /** The cursor starts in the note. */
  atNote?: boolean;
}>();
const emit = defineEmits<{
  close: [];
  save: [change: { meaning: string | null; note: string | null; pinned: boolean }];
}>();

const { t } = useI18n();
const meaning = ref('');
const note = ref('');
const pinned = ref(false);

watch(
  () => props.open,
  (open) => {
    if (!open || !props.card) return;
    meaning.value = props.card.meaning ?? '';
    note.value = props.card.note ?? '';
    pinned.value = props.card.pinned;
  },
  { immediate: true },
);

const save = () => {
  emit('save', { meaning: meaning.value.trim() || null, note: note.value.trim() || null, pinned: pinned.value });
};
</script>

<template>
  <StudyWindow :open="open" :title="`${t('study.edit.title')} ${card?.word.headword ?? ''}`" size="small" data-testid="study-edit" @close="emit('close')">
    <form id="nd-study-edit" class="edit-card" @submit.prevent="save">
      <label class="edit-card__field">
        <span>{{ t('study.edit.meaning') }}</span>
        <textarea
          v-model="meaning"
          class="nd-input"
          :data-autofocus="atNote ? undefined : ''"
          rows="2"
          maxlength="500"
          :placeholder="t('study.edit.meaningPlaceholder')"
          data-testid="study-edit-meaning"
        />
      </label>
      <label class="edit-card__field">
        <span>{{ t('study.edit.note') }}</span>
        <textarea
          v-model="note"
          class="nd-input"
          :data-autofocus="atNote ? '' : undefined"
          rows="3"
          maxlength="1000"
          data-testid="study-edit-note"
        />
      </label>
      <StudyLine v-if="card?.scene && !card.own" :name="t('study.edit.pin')" class="edit-card__pin">
        <StudySwitch v-model="pinned" :label="t('study.edit.pin')" data-testid="study-edit-pin" />
      </StudyLine>
    </form>
    <template #foot>
      <button type="submit" form="nd-study-edit" class="nd-btn-accent" :disabled="saving" data-testid="study-edit-save">{{ t('study.edit.save') }}</button>
    </template>
  </StudyWindow>
</template>

<style scoped>
.edit-card {
  display: grid;
  gap: 16px;
}

.edit-card__field {
  display: grid;
  gap: 6px;
  font-size: 14px;
  color: var(--ink-muted);
}

.edit-card__field .nd-input {
  height: auto;
  padding-block: 9px;
  font-size: 15px;
}

.edit-card .edit-card__pin {
  padding: 0;
  border: 0;
}
</style>
