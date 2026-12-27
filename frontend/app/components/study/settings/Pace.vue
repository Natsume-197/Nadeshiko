<script setup lang="ts">
import { ankiFsrs6Weights } from '@brigadasos/nadeshiko-shared/fsrs6';
import { readFsrs7Weights } from '@brigadasos/nadeshiko-shared/fsrs7';
import type { StudySettings, StudySettingsPatch } from '~/utils/study';

/** The numbers of a pace, as Anki and other apps write them. How many there are says which FSRS they are for. */
const props = defineProps<{ settings: StudySettings; form: string }>();
const emit = defineEmits<{ save: [patch: StudySettingsPatch]; ready: [isReady: boolean]; done: [] }>();

const { t } = useI18n();
const now = (props.settings.weights ?? []).map((one) => Number(one.toFixed(4))).join(', ');
const text = ref(now);
const isWrong = ref(false);
watch(text, () => {
  isWrong.value = false;
});
watch(
  () => text.value.trim() !== '' && text.value.trim() !== now,
  (isReady) => emit('ready', isReady),
  { immediate: true },
);

const field = useTemplateRef<HTMLTextAreaElement>('field');
onMounted(() => {
  field.value?.focus();
  field.value?.select();
});

function save() {
  const numbers = text.value.split(/[\s,;]+/).filter(Boolean);
  const weights = ankiFsrs6Weights(numbers) ?? readFsrs7Weights(numbers);
  isWrong.value = weights === null;
  if (!weights) return;
  // The one that is worked out from their answers would take its place.
  emit('save', { weights, options: { autoFit: false } });
  emit('done');
}
</script>

<template>
  <form :id="form" class="pace" @submit.prevent="save">
    <p>{{ t('study.memory.numbersAbout') }}</p>
    <textarea ref="field" v-model="text" class="nd-input" rows="6" spellcheck="false" :aria-label="t('study.memory.numbers')" :aria-invalid="isWrong" data-testid="study-set-weights" />
    <p v-if="isWrong" class="pace__wrong" role="alert">{{ t('study.memory.numbersWrong') }}</p>
  </form>
</template>

<style scoped>
.pace {
  display: grid;
  gap: 12px;
  font-size: 14px;
  line-height: 1.5;
  color: var(--ink-muted);
}

.pace textarea {
  width: 100%;
  height: auto;
  padding-block: 10px;
  font-size: 14px;
  line-height: 1.5;
  font-variant-numeric: tabular-nums;
}

.pace textarea[aria-invalid='true'] {
  border-color: var(--danger);
}

.pace__wrong {
  color: var(--danger);
}

/* Any smaller and the iPhone zooms in. */
@media (max-width: 640px) {
  .pace textarea {
    font-size: 16px;
  }
}
</style>
