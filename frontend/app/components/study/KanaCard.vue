<script setup lang="ts">
import type { KanjiExercise } from '@brigadasos/nadeshiko-shared/studyApi';
import { readsAs } from '@brigadasos/nadeshiko-shared/studyKana';
import KanjiStrokes from '~/components/search/segment/KanjiStrokes.vue';

/** A kana to read: the reader types how it sounds in romaji, the card says whether it was right, and Enter again
 * answers with that. The buttons below still let them answer otherwise. */
const props = defineProps<{ exercise: KanjiExercise; revealed: boolean }>();
const emit = defineEmits<{ reveal: []; answer: [knew: boolean] }>();
const { t } = useI18n();

const typed = ref('');
const right = ref<boolean | null>(null);
const field = useTemplateRef<HTMLInputElement>('field');
const next = useTemplateRef<HTMLButtonElement>('next');

const romaji = computed(() => props.exercise.readings[0] ?? '');
const others = computed(() => props.exercise.readings.slice(1));
const letters = computed(() =>
  props.exercise.parts?.length
    ? props.exercise.parts
    : [{ character: props.exercise.character, strokes: props.exercise.strokes, numbers: props.exercise.numbers }],
);

function check() {
  if (props.revealed || !typed.value.trim()) return;
  right.value = readsAs(props.exercise.character, typed.value);
  emit('reveal');
}

// The card takes the focus when it turns (so a screen reader reads it); the field or the next button takes it after.
async function focus() {
  await nextTick();
  await nextTick();
  (props.revealed ? (right.value === null ? null : next.value) : field.value)?.focus({ preventScroll: true });
}
onMounted(focus);
watch(() => props.revealed, focus);
</script>

<template>
  <div class="kana-card" data-testid="kana-exercise">
    <div class="kana-card__head">
      <strong>{{ t('study.kana.read') }}</strong>
    </div>
    <strong class="kana-card__glyph" lang="ja">{{ exercise.character }}</strong>

    <form v-if="!revealed" class="kana-card__answer" @submit.prevent="check">
      <label class="kana-card__label" for="kana-answer">{{ t('study.kana.type') }}</label>
      <input
        id="kana-answer"
        ref="field"
        v-model="typed"
        class="nd-input kana-card__field"
        autocomplete="off"
        autocapitalize="off"
        autocorrect="off"
        spellcheck="false"
        enterkeyhint="done"
        lang="en"
        data-testid="kana-answer"
      />
      <button type="submit" class="nd-btn-accent" :disabled="!typed.trim()" data-testid="kana-check">
        {{ t('study.kanji.check.action') }}
      </button>
    </form>

    <template v-else>
      <p class="kana-card__romaji" data-testid="kana-romaji">
        {{ romaji }}<small v-if="others.length"> · {{ others.join(' · ') }}</small>
      </p>
      <p v-if="right !== null" class="kana-card__verdict" :data-result="right ? 'right' : 'wrong'" role="status">
        {{ right ? t('study.kana.right') : t('study.kana.wrong', { typed: typed.trim() }) }}
      </p>
      <div v-if="letters.some((letter) => letter.strokes.length)" class="kana-card__strokes">
        <KanjiStrokes
          v-for="letter in letters"
          :key="letter.character"
          :kanji="letter.character"
          :strokes="letter.strokes"
          :numbers="letter.numbers"
          grid
        />
      </div>
      <div v-if="exercise.similar?.length" class="kana-card__similar" data-testid="kana-similar">
        <span>{{ t('study.kana.similar') }}</span>
        <span v-for="item in exercise.similar" :key="item.character" class="kana-card__chip">
          <span lang="ja">{{ item.character }}</span>
          <small v-if="item.meaning">{{ item.meaning }}</small>
        </span>
      </div>
      <button
        v-if="right !== null"
        ref="next"
        type="button"
        class="nd-btn-accent"
        data-testid="kana-next"
        @click="emit('answer', right)"
      >
        {{ t('study.kana.next') }}
      </button>
    </template>
  </div>
</template>

<style scoped>
.kana-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 14px;
  padding: 18px;
  text-align: center;
  cursor: default;
}

.kana-card__head {
  font-size: 14px;
  color: var(--ink-muted);
}

.kana-card__glyph {
  font-size: clamp(88px, 22vw, 136px);
  font-weight: 500;
  line-height: 1.1;
}

.kana-card__answer {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 10px;
  width: min(100%, 320px);
}

.kana-card__label {
  width: 100%;
  font-size: 14px;
  color: var(--ink-muted);
}

.kana-card__field {
  flex: 1;
  min-width: 0;
  padding: 10px 12px;
  font-size: 18px;
  text-align: center;
}

.kana-card__romaji {
  font-size: 28px;
  font-weight: 600;
}

.kana-card__romaji small {
  font-size: 16px;
  font-weight: 400;
  color: var(--ink-muted);
}

.kana-card__verdict {
  font-size: 15px;
}

.kana-card__verdict[data-result='right'] {
  color: var(--study-new);
}

.kana-card__verdict[data-result='wrong'] {
  color: var(--danger);
}

.kana-card__strokes {
  display: flex;
  gap: 8px;
  justify-content: center;
}

.kana-card__strokes > * {
  width: 120px;
}

.kana-card__similar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 8px;
  font-size: 14px;
  color: var(--ink-muted);
}

.kana-card__chip {
  display: inline-flex;
  gap: 6px;
  align-items: baseline;
  padding: 3px 10px;
  border: 1px solid var(--line);
  border-radius: 999px;
  color: var(--ink);
}

.kana-card__chip span {
  font-size: 18px;
}
</style>
