<script setup lang="ts">
import { glossLanguageFor } from '~/utils/wordCard';
import { handleApiError } from '~/utils/apiError';
import { studyApi, type SentenceWord } from '~/utils/study';

/** Which words of a sentence to study. The word the reader searched, or the only one they do not know, comes chosen. */
const { t, locale } = useI18n();
const picking = useStudyPicking();
const { study } = useStudyWords();

const words = ref<SentenceWord[] | null>(null);
const chosen = ref<number[]>([]);
const failed = ref(false);
const saving = ref(false);

async function load() {
  const sentence = picking.value;
  words.value = null;
  chosen.value = [];
  failed.value = false;
  if (!sentence) return;
  try {
    const found = (await studyApi.sentence(sentence.publicId, glossLanguageFor(locale.value))).words;
    if (picking.value !== sentence) return;
    words.value = found;
    const fresh = found.filter((word) => !word.key && !word.known);
    const searched = found.filter(
      (word) => !word.key && sentence.matches.some((match) => match.b < word.e && word.b < match.e),
    );
    const start = searched.length > 0 ? searched : fresh.length === 1 ? fresh : [];
    chosen.value = start.map((word) => word.wordId);
  } catch (error) {
    if (picking.value !== sentence) return;
    failed.value = true;
    handleApiError('study:sentence-words-failed', error, { toastKey: false });
  }
}
watch(picking, load, { immediate: true });

const close = () => {
  picking.value = null;
};

async function save() {
  const segment = picking.value?.publicId;
  const picked = (words.value ?? []).filter((word) => chosen.value.includes(word.wordId));
  saving.value = true;
  const saved = await study(
    picked.map(({ wordId, headword, reading }) => ({ wordId, headword, reading, segment })),
    'scene',
  );
  saving.value = false;
  if (saved) close();
}
</script>

<template>
  <CommonBaseModal
    :open="picking !== null"
    labelledby="nd-study-pick-title"
    overlay-class="items-end justify-center bg-fixed-scrim/60 sm:items-center"
    panel-class="flex max-h-[85dvh] w-full max-w-lg flex-col rounded-t-xl border border-hairline bg-background text-ink sm:mx-4 sm:rounded-xl"
    data-testid="study-pick"
    @close="close"
  >
    <header class="pick__head">
      <h2 id="nd-study-pick-title" class="pick__title">{{ t('study.add.pickTitle') }}</h2>
      <p class="pick__sentence" lang="ja">{{ picking?.text }}</p>
    </header>

    <div class="pick__body">
      <p v-if="failed" class="pick__none">
        {{ t('study.add.pickFailed') }}
        <button type="button" class="nd-btn nd-btn-sm" @click="load">{{ t('study.review.retry') }}</button>
      </p>
      <span v-else-if="!words" class="nd-spinner pick__spinner" role="status" :aria-label="t('study.loading')" />
      <p v-else-if="words.length === 0" class="pick__none">{{ t('study.add.noWords') }}</p>
      <ul v-else>
        <li v-for="word in words" :key="word.wordId">
          <label class="pick__word" :class="{ 'is-off': word.key }">
            <input
              v-model="chosen"
              type="checkbox"
              :value="word.wordId"
              :disabled="Boolean(word.key)"
              :data-testid="`study-pick-word-${word.wordId}`"
            />
            <span class="pick__text">
              <span class="pick__headword" lang="ja">
                <template v-if="word.furigana">
                  <template v-for="(part, i) in word.furigana" :key="i">
                    <ruby v-if="part.ruby">{{ part.text }}<rt>{{ part.ruby }}</rt></ruby><template v-else>{{ part.text }}</template>
                  </template>
                </template>
                <ruby v-else-if="word.reading">{{ word.headword }}<rt>{{ word.reading }}</rt></ruby>
                <template v-else>{{ word.headword }}</template>
              </span>
              <span class="pick__gloss">{{ word.gloss }}</span>
            </span>
            <span v-if="word.key || word.known" class="pick__state">{{ t(word.key ? 'study.add.studying' : 'study.add.known') }}</span>
          </label>
        </li>
      </ul>
    </div>

    <footer class="pick__foot">
      <button type="button" class="nd-btn" @click="close">{{ t('study.edit.cancel') }}</button>
      <button type="button" class="nd-btn-accent" :disabled="saving || chosen.length === 0" data-testid="study-pick-save" @click="save">
        {{ t('study.add.go') }}
      </button>
    </footer>
  </CommonBaseModal>
</template>

<style scoped>
.pick__head {
  padding: 20px 20px 12px;
}

.pick__title {
  font-size: 18px;
  font-weight: 700;
}

.pick__sentence {
  margin-top: 6px;
  font-size: 15px;
  color: var(--ink-muted);
}

.pick__body {
  min-height: 0;
  flex: 1;
  overflow-y: auto;
  border-block: 1px solid var(--line);
}

.pick__none {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  padding: 32px 20px;
  text-align: center;
  color: var(--ink-muted);
}

.pick__spinner {
  display: block;
  margin: 36px auto;
}

.pick__word {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 10px 20px;
  cursor: pointer;
}

.pick__word:hover {
  background: var(--surface-hover);
}

.pick__word.is-off {
  cursor: default;
  opacity: 0.6;
}

.pick__word input {
  width: 18px;
  height: 18px;
  flex-shrink: 0;
  accent-color: var(--accent);
}

.pick__text {
  display: flex;
  min-width: 0;
  flex: 1;
  flex-direction: column;
}

.pick__headword {
  font-size: 19px;
  line-height: 1.7;
}

.pick__headword rt {
  font-size: 11px;
  color: var(--ink-muted);
}

.pick__gloss {
  overflow: hidden;
  font-size: 13px;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--ink-muted);
}

.pick__state {
  flex-shrink: 0;
  font-size: 13px;
  color: var(--ink-muted);
}

.pick__foot {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
  padding: 14px 20px calc(14px + env(safe-area-inset-bottom));
}
</style>
