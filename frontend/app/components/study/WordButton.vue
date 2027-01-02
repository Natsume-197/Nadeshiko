<script setup lang="ts">
import { onClickOutside, onKeyStroke } from '@vueuse/core';
import { mdiCards, mdiCheckCircle, mdiCheckCircleOutline, mdiEyeOff, mdiPauseCircleOutline } from '@mdi/js';
import { isStudyingStanding, standingOf, type WordChoice, type WordStanding } from '~/utils/wordMenu';

/**
 * How the reader stands with one JMdict word, as an icon, with what they can say of it and do about its card in a
 * menu. Sized to the buttons of the definition box (`entry`) or of the word card (`card`).
 */
const props = defineProps<{
  wordId: number;
  headword: string;
  reading?: string | null;
  /** The scene on screen, which the word's first card will show. */
  segment?: string | null;
  where: string;
  size: 'card' | 'entry';
  newTab?: boolean;
}>();
const emit = defineEmits<{ chosen: [choice: WordChoice] }>();

const { t } = useI18n();
const user = userStore();
const { wordStates, loadWordState } = useVocabulary();
const { signedIn, choose } = useStudyWords();
const { placeOf } = useWordPlace();

const open = ref(false);
const busy = ref(false);
const root = ref<HTMLElement | null>(null);
const close = () => {
  open.value = false;
};
onClickOutside(root, close);
onKeyStroke('Escape', close);

// What is known shows meanwhile, but it is asked again: the word may have changed in a review, in another tab or on the
// reader's phone.
watch(
  [() => props.wordId, () => user.isLoggedIn],
  ([wordId]) => {
    close();
    void loadWordState(wordId, Boolean(wordStates.value[wordId]));
  },
  { immediate: true },
);

const ICONS: Record<WordStanding, string> = {
  unknown: mdiCheckCircleOutline,
  mature: mdiCheckCircle,
  mastered: mdiCheckCircle,
  covered: mdiCheckCircleOutline,
  young: mdiCards,
  learning: mdiCards,
  new: mdiCards,
  suspended: mdiPauseCircleOutline,
  ignored: mdiEyeOff,
};
const info = computed(() => (user.isLoggedIn ? wordStates.value[props.wordId] : undefined));
const standing = computed(() => standingOf(info.value?.state));
const icon = computed(() =>
  isStudyingStanding(standing.value) && info.value?.paused ? mdiPauseCircleOutline : ICONS[standing.value],
);
const label = computed(() => {
  if (standing.value === 'unknown') return t('vocabulary.wordMenu.ask');
  return [t(`vocabulary.wordState.${standing.value}`), info.value && placeOf(info.value)].filter(Boolean).join(' · ');
});

function toggle() {
  if (signedIn()) open.value = !open.value;
}

async function pick(choice: WordChoice) {
  close();
  emit('chosen', choice);
  const { wordId, headword, reading, segment, where } = props;
  busy.value = true;
  await choose(choice, { wordId, headword, reading, segment }, info.value, where);
  busy.value = false;
}
</script>

<template>
  <span ref="root" class="word-button">
    <button
      type="button"
      class="word-button__icon"
      :class="[`is-${standing}`, `size-${size}`]"
      :aria-expanded="open"
      aria-haspopup="menu"
      :aria-label="label"
      :title="label"
      :disabled="busy"
      data-testid="word-state-button"
      @click="toggle"
    >
      <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path :d="icon" fill="currentColor" /></svg>
    </button>
    <span v-if="open" class="word-button__menu">
      <StudyWordMenu :info="info" :new-tab="newTab" @choose="pick" @leave="close" />
    </span>
  </span>
</template>

<style scoped>
.word-button {
  position: relative;
  display: inline-flex;
}

/* Icon-only, like the buttons beside it; the icon and its colour are the state. */
.word-button__icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: background-color 0.12s ease;
}
.word-button__icon.size-card {
  width: 24px;
  height: 24px;
  border-radius: 4px;
}
.word-button__icon.size-entry {
  width: 32px;
  height: 32px;
  border-radius: 8px;
}
.word-button__icon:hover,
.word-button__icon:focus-visible,
.word-button__icon[aria-expanded='true'] {
  background: var(--surface-lift);
}

/* A word they have said nothing of stays quiet: it is an offer, not news. */
.is-unknown {
  color: var(--ink-faint);
}
.is-mature,
.is-mastered,
.is-covered {
  color: rgb(34 197 94);
}
.is-young,
.is-learning,
.is-new {
  color: rgb(56 189 248);
}
.is-suspended,
.is-ignored {
  color: var(--ink-muted);
}

.word-button__menu {
  position: absolute;
  top: calc(100% + 4px);
  right: 0;
  z-index: 50;
  display: block;
  min-width: 190px;
  padding: 4px;
  border: 1px solid var(--line);
  border-radius: 10px;
  background: var(--surface);
  box-shadow: 0 12px 32px rgb(0 0 0 / 0.35);
}
</style>
