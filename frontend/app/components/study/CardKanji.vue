<script setup lang="ts">
import type { KanjiCardData } from '~/utils/kanjiLookup';

/** The kanji of a word, each with what it means. */
defineProps<{ kanji: readonly KanjiCardData[] }>();

const MEANINGS = 3;

const { t } = useI18n();
const localePath = useLocalePath();
</script>

<template>
  <ul class="card-kanji" data-testid="study-kanji">
    <li v-for="one in kanji" :key="one.character">
      <NuxtLink
        :to="localePath(`/kanji/${one.character}`)"
        target="_blank"
        class="card-kanji__link"
        :title="t('tokenTooltip.kanjiPage')"
        @click.stop
      >
        <span class="card-kanji__sign" lang="ja">{{ one.character }}</span>
        <span :lang="one.meaningsLanguage">{{ one.meanings.slice(0, MEANINGS).join(', ') }}</span>
      </NuxtLink>
    </li>
  </ul>
</template>

<style scoped>
.card-kanji {
  display: flex;
  flex-wrap: wrap;
  gap: 2px 18px;
  margin-top: 12px;
  font-size: calc(14px * var(--card-text, 1));
  color: var(--ink-muted);
}

.card-kanji__link {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-height: 36px;
}

.card-kanji__link:hover {
  color: var(--ink);
}

.card-kanji__sign {
  font-size: calc(24px * var(--card-text, 1));
  line-height: 1;
  color: var(--ink);
}
</style>
