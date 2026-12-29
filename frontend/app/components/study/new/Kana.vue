<script setup lang="ts">
import type { SourceName } from '@brigadasos/nadeshiko-shared/studyApi';
import { mdiCheck } from '@mdi/js';
import { kanaCourse, kanaRows } from '@brigadasos/nadeshiko-shared/studyKana';

/** Hiragana, katakana or both: each one is a whole course, in its only order, so there is nothing else to choose. */
const props = defineProps<{ isHere: (characters: string) => boolean; has: (source: SourceName) => boolean; busy: boolean }>();
const emit = defineEmits<{ toggle: [source: SourceName] }>();
const { t } = useI18n();
const { formatNumber } = useFormat();

const courses = computed(() =>
  (['hiragana', 'katakana'] as const).map((script) => {
    const characters = kanaCourse(script);
    const isHere = props.isHere(characters);
    const count = formatNumber(kanaRows(script).flatMap(({ units }) => units).length);
    return {
      script,
      letter: script === 'hiragana' ? 'あ' : 'ア',
      name: t(`study.kana.${script}`),
      about: isHere ? t('study.kana.here') : t('study.kana.count', { count }),
      isHere,
      source: {
        kanji: { name: t(`study.kana.${script}`), unit: 'kana', characters, skill: 'recognition' },
      } satisfies SourceName,
    };
  }),
);
</script>

<template>
  <ul class="kana">
    <li v-for="{ script, letter, name, about, isHere: isLearned, source } in courses" :key="script">
      <button type="button" class="kana__course" :class="{ 'is-on': has(source) }" :aria-pressed="has(source)" :disabled="isLearned || busy" :data-testid="`study-kana-${script}`" @click="emit('toggle', source)">
        <i v-if="!isLearned"><UiBaseIcon v-if="has(source)" :path="mdiCheck" w="w-[15px]" h="h-[15px]" :size="15" /></i>
        <span lang="ja" aria-hidden="true">{{ letter }}</span>
        <b>{{ name }}</b>
        <small>{{ about }}</small>
      </button>
    </li>
  </ul>
</template>

<style scoped>
.kana {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
}

.kana__course {
  position: relative;
  display: grid;
  width: 100%;
  justify-items: center;
  padding: 24px 12px 20px;
  border: 1px solid var(--line);
  border-radius: 8px;
  text-align: center;
  transition:
    background-color 150ms ease,
    border-color 150ms ease;
}

.kana__course:hover:not(:disabled) {
  background: var(--surface-lift);
}

.kana__course:hover:not(:disabled, .is-on) {
  border-color: var(--line-hover);
}

.kana__course.is-on {
  border-color: var(--ink);
}

.kana__course i {
  position: absolute;
  top: 12px;
  right: 12px;
  display: grid;
  width: 22px;
  height: 22px;
  place-items: center;
  border: 1.5px solid var(--ink-faint);
  border-radius: 50%;
}

.kana__course.is-on i {
  border-color: var(--ink);
  background: var(--ink);
  color: var(--background);
}

.kana__course:disabled {
  opacity: 0.45;
}

.kana__course span {
  margin-bottom: 14px;
  font-size: 64px;
  line-height: 1.1;
}

.kana__course b {
  font-size: 16px;
  font-weight: 600;
  line-height: 24px;
}

.kana__course small {
  font-size: 14px;
  line-height: 20px;
  color: var(--ink-muted);
}

@media (max-width: 640px) {
  .kana__course {
    border-color: transparent;
    border-radius: 16px;
    background: var(--study-panel);
  }

  .kana__course.is-on {
    border-color: var(--ink);
  }
}
</style>
