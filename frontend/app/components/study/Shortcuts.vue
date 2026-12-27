<script setup lang="ts">
import { type ChangedKeys, keyLabel, keyRows } from '~/utils/studyKeys';

/** The keys of a review. */
const props = defineProps<{
  open: boolean;
  fourButtons: boolean;
  /** The ones the reader changed. */
  keys?: ChangedKeys;
  /** With a card of Anki on the table, which only sounds. */
  anki?: boolean;
}>();
const emit = defineEmits<{ close: [] }>();

const { t } = useI18n();
const localePath = useLocalePath();

/** What there is to do with a card of Anki. */
const WITH_ANKI = ['reveal', 'again', 'hard', 'good', 'easy', 'undo', 'replay'];
const TEXTS: Record<string, () => string> = {
  reveal: () => t('study.keys.reveal', { button: t(props.fourButtons ? 'study.review.good' : 'study.review.knew') }),
  replay: () => t(props.anki ? 'ankiDeck.review.replay' : 'study.keys.replay'),
};
const rows = computed(() => [
  ...keyRows(props.keys, props.fourButtons)
    .filter(({ action, key }) => key !== '' && action !== 'help' && (!props.anki || WITH_ANKI.includes(action)))
    .map(({ action, text, key }) => ({
      keys: [keyLabel(key, t('study.keys.space'))],
      text: TEXTS[action]?.() ?? t(text),
    })),
  { keys: ['Esc'], text: t('study.review.exit') },
]);
</script>

<template>
  <CommonBaseModal
    :open="open"
    labelledby="nd-study-keys-title"
    panel-class="mx-4 max-h-[85dvh] w-full max-w-sm overflow-y-auto rounded-xl border border-hairline bg-background text-ink"
    data-testid="study-shortcuts-dialog"
    @close="emit('close')"
  >
    <div class="nd-modal-header">
      <h2 id="nd-study-keys-title" class="font-bold">{{ t('study.review.shortcuts') }}</h2>
      <button type="button" class="nd-btn-ghost" @click="emit('close')">{{ t('study.close') }}</button>
    </div>
    <div class="space-y-2.5 p-4">
      <SearchModalShortcutRow v-for="row in rows" :key="row.text" :keys="row.keys" :description="row.text" />
      <NuxtLink :to="localePath('/study/settings#keys')" class="shortcuts__change" data-testid="study-keys-change">{{ t('study.keys.change') }}</NuxtLink>
    </div>
  </CommonBaseModal>
</template>

<style scoped>
.shortcuts__change {
  display: inline-block;
  padding-top: 6px;
  font-size: 14px;
  color: var(--ink-muted);
  text-decoration: underline;
  text-underline-offset: 3px;
}

.shortcuts__change:hover {
  color: var(--ink);
}
</style>
