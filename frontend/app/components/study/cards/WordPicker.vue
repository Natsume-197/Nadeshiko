<script setup lang="ts">
import { parseStudyCardKey } from '@brigadasos/nadeshiko-shared/study';
import { romajiToKana } from '#shared/utils/learnSearch';
import { toHiragana } from '#shared/utils/wordEntry';
import { apiErrorStatus, handleApiError } from '~/utils/apiError';
import type { StudyCard } from '~/utils/study';
import { type FoundWord, studyCardsApi } from '~/utils/studyCards';

/** The word a card should have been for: another one written or read the same, or whatever the reader types. */
const props = defineProps<{
  open: boolean;
  card: { key: string; word: Pick<StudyCard['word'], 'headword'> };
  move: (word: FoundWord) => Promise<void>;
  /** What choosing one does, when it is not to move a card. */
  about?: string;
}>();
const emit = defineEmits<{ close: [] }>();

const { t } = useI18n();

const text = ref('');
const words = shallowRef<FoundWord[] | null>(null);
/** What went wrong, for the reader. */
const trouble = ref('');
const moving = ref(false);
let typing: ReturnType<typeof setTimeout> | undefined;
let request: AbortController | undefined;

async function search() {
  request?.abort();
  const turn = new AbortController();
  request = turn;
  trouble.value = '';
  const typed = text.value.trim();
  if (!typed) {
    words.value = [];
    return;
  }
  const card = parseStudyCardKey(props.card.key);
  // The dictionary is asked for an exact spelling. The words read like the card's are the ones it gets mixed up with.
  const read = typed === props.card.word.headword ? card?.reading : romajiToKana(typed);
  const spellings = [...new Set([typed, read ?? typed, toHiragana(typed)])];
  try {
    const answers = await Promise.all(spellings.map((spelling) => studyCardsApi.words(spelling, turn.signal)));
    if (turn.signal.aborted) return;
    const found = new Map(answers.flatMap((answer) => answer.words).map((word) => [word.wordId, word]));
    if (card) found.delete(card.wordId);
    words.value = [...found.values()];
  } catch (error) {
    if (turn.signal.aborted) return;
    words.value = [];
    trouble.value = t('study.new.searchFailed');
    handleApiError('study:card-words-failed', error, { toastKey: false });
  }
}

watch(
  () => props.open,
  (open) => {
    request?.abort();
    clearTimeout(typing);
    if (!open) return;
    text.value = props.card.word.headword;
    words.value = null;
    void search();
  },
);
onBeforeUnmount(() => request?.abort());

function onInput() {
  clearTimeout(typing);
  typing = setTimeout(search, 250);
}

async function choose(word: FoundWord) {
  moving.value = true;
  trouble.value = '';
  try {
    await props.move(word);
    emit('close');
  } catch (error) {
    if (apiErrorStatus(error) === 409) trouble.value = t('study.cards.word.taken', { word: word.headword });
    else handleApiError('study:card-move-failed', error);
  } finally {
    moving.value = false;
  }
}
</script>

<template>
  <StudyWindow :open="open" :title="t('study.cards.word.title')" size="list" data-testid="study-word-picker" @close="emit('close')">
    <p class="word-picker__about">{{ about ?? t('study.cards.word.about') }}</p>
    <input
      v-model="text"
      type="search"
      class="nd-input word-picker__search"
      :aria-label="t('study.cards.word.search')"
      :placeholder="t('study.cards.word.search')"
      maxlength="50"
      autocomplete="off"
      autocapitalize="off"
      spellcheck="false"
      data-autofocus
      data-testid="study-word-search"
      @input="onInput"
    />
    <div class="word-picker__found">
      <p class="word-picker__trouble" role="alert">{{ trouble }}</p>
      <span v-if="!words" class="nd-spinner word-picker__spinner" role="status" :aria-label="t('study.loading')" />
      <p v-else-if="words.length === 0 && !trouble && text.trim()" class="word-picker__none" role="status">{{ t('study.cards.word.none') }}</p>
      <ul v-else>
        <li v-for="word in words" :key="word.wordId">
          <button type="button" class="word-picker__word" :disabled="moving" data-testid="study-word-option" @click="choose(word)">
            <span class="word-picker__head" lang="ja"><b>{{ word.headword }}</b><small v-if="word.reading && word.reading !== word.headword">{{ word.reading }}</small></span>
            <span class="word-picker__gloss">{{ word.gloss }}</span>
          </button>
        </li>
      </ul>
    </div>
  </StudyWindow>
</template>

<style scoped>
.word-picker__about {
  margin-bottom: 14px;
  font-size: 14px;
  color: var(--ink-muted);
}

.word-picker__search {
  height: 44px;
  font-size: 16px;
}

/* It does not move while the words come and go. */
.word-picker__found {
  min-height: min(280px, 40dvh);
  margin: 10px -12px -12px;
}

.word-picker__trouble:not(:empty) {
  padding: 8px 12px;
  font-size: 14px;
  color: var(--danger);
}

.word-picker__none {
  padding: 32px 12px;
  text-align: center;
  color: var(--ink-muted);
}

.word-picker__spinner {
  display: block;
  margin: 36px auto;
}

.word-picker__word {
  display: grid;
  width: 100%;
  gap: 2px;
  padding: 9px 12px;
  border-radius: 8px;
  text-align: start;
}

.word-picker__word:hover {
  background: var(--surface-lift);
}

.word-picker__word:focus-visible {
  outline-offset: -2px;
}

.word-picker__word:disabled {
  opacity: 0.5;
}

.word-picker__head b {
  font-size: 18px;
  font-weight: 600;
}

.word-picker__head small {
  margin-inline-start: 10px;
  font-size: 13px;
  color: var(--ink-faint);
}

.word-picker__gloss {
  font-size: 14px;
  color: var(--ink-muted);
}
</style>
