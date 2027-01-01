<script setup lang="ts">
import { mdiFormatListBulletedSquare, mdiMovieOpen, mdiTextBox } from '@mdi/js';
import { STUDY_EXAMPLE } from '~/utils/studyExample';

/** Where the cards come from and what a deck is, told with one title: its words are cards, and the deck is the pile of
 * them. */
const { t } = useI18n();
const { cover, word, others } = STUDY_EXAMPLE;
const words = [others[0], word, others[1]];

/** With the icons that they have where a deck is made. */
const SOURCES = [
  { id: 'show', icon: mdiMovieOpen },
  { id: 'list', icon: mdiFormatListBulletedSquare },
  { id: 'text', icon: mdiTextBox },
];
const steps = ['source', 'cards', 'deck'] as const;
</script>

<template>
  <StudyHomeThreeCards v-slot="{ step }" :steps="steps" texts="study.firstSteps.decks" data-testid="study-how-decks">
    <img v-if="step === 'source'" :src="cover" alt="" draggable="false" class="cover" />
    <span v-else-if="step === 'cards'" class="words">
      <b v-for="one in words" :key="one" lang="ja">{{ one }}</b>
    </span>
    <span v-else class="deck">
      <span class="deck__top">
        <b>{{ t('study.decks.firstName') }}</b>
        <span class="deck__sources"><span v-for="{ id, icon } in SOURCES" :key="id" :class="`is-${id}`"><UiBaseIcon :path="icon" w="w-5" h="h-5" :size="20" /></span></span>
      </span>
    </span>
  </StudyHomeThreeCards>
</template>

<style scoped>
.is-show {
  color: var(--study-learn);
}

.is-list {
  color: var(--study-due);
}

.is-text {
  color: var(--study-paused);
}

.cover {
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: top;
}

.words {
  display: flex;
  flex: 1;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4.5cqh;
}

/* Each one is a card. */
.words b {
  display: grid;
  width: min(max(84px, 50cqh), 100cqw - 32px);
  height: 23cqh;
  place-content: center;
  overflow: hidden;
  border: 1px solid var(--line);
  border-radius: 10px;
  background: var(--study-panel);
  font-size: clamp(15px, 9cqh, 36px);
  font-weight: 600;
  white-space: nowrap;
}

/* The pile of those cards. */
.deck {
  display: grid;
  flex: 1;
  place-content: center;
  padding: 0 16px 16px;
}

.deck__top {
  display: grid;
  width: min(max(92px, 57cqh), 100cqw - 28px);
  height: max(62px, 48cqh);
  place-content: center;
  gap: 12px;
  border: 1px solid var(--line);
  border-radius: 10px;
  background: var(--study-panel);
  box-shadow:
    0 9px 0 -4px var(--study-panel),
    0 9px 0 -3px var(--line),
    0 18px 0 -8px var(--study-panel),
    0 18px 0 -7px var(--line);
}

.deck__top b {
  font-size: clamp(14px, 7cqh, 28px);
  font-weight: 600;
}

.deck__sources :deep(svg) {
  width: clamp(20px, 9cqh, 34px);
  height: clamp(20px, 9cqh, 34px);
}

.deck__sources {
  display: flex;
  justify-content: center;
  gap: 10px;
}
</style>
