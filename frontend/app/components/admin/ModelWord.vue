<script setup lang="ts">
import type { SaidWordOption } from '~/utils/saidWords';

/** A word that is thought to be said somewhere, after the mark that says who thinks so. */
defineProps<{ word: SaidWordOption | null; isName?: boolean; isQuiet?: boolean; isDoubt?: boolean }>();
defineSlots<{ default(): unknown }>();

const { t } = useI18n();
</script>

<template>
  <p class="word" :class="{ 'is-quiet': isQuiet }">
    <span class="word__mark"><slot /></span>
    <b :lang="word ? 'ja' : undefined">{{ word?.headword ?? t(isName ? 'study.cards.changed.name' : 'study.cards.changed.none') }}</b>
    <small v-if="word">{{ word.gloss }}</small>
    <i v-if="isDoubt">{{ t('adminWords.unsure') }}</i>
  </p>
</template>

<style scoped>
.word {
  display: flex;
  min-width: 0;
  align-items: baseline;
  gap: 10px;
  white-space: nowrap;
}

.word__mark {
  display: inline-flex;
  min-width: 18px;
  flex-shrink: 0;
  align-self: center;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  color: var(--ink-faint);
}

.word b {
  flex-shrink: 0;
  font-size: 16px;
  font-weight: 600;
}

.word small {
  min-width: 0;
  overflow: hidden;
  font-size: 13px;
  text-overflow: ellipsis;
  color: var(--ink-faint);
}

.word i {
  flex-shrink: 0;
  font-size: 13px;
  font-style: normal;
  color: var(--ink-faint);
}

.word.is-quiet {
  color: var(--ink-muted);
}

.word.is-quiet b {
  font-weight: 500;
}
</style>
