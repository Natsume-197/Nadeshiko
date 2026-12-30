<script setup lang="ts">
import type { FramedCard } from '~/utils/ankiDeck';
import type { CardStanding } from '~/utils/studyCards';

/** A card of the list as Anki draws it, and how it goes under it. While it is not here, whatever goes in its place. */
defineProps<{ card?: FramedCard | null; label: string; standing: CardStanding; about: string }>();

const { t } = useI18n();
const account = userStore();
const { play } = useSceneAudio();
</script>

<template>
  <div v-if="card" class="drawn-card" data-testid="study-card-in-anki">
    <StudyAnkiCard :card="card" revealed looking :label="label" :next="[]" :reader="Number(account.userId)" :keys="['escape', 'arrowleft', 'arrowright']" @play="play([$event])" />
  </div>
  <slot v-else />
  <p class="drawn-card__foot">
    <span class="drawn-card__state" data-testid="study-card-state"><StudyCardsDot :standing="standing" />{{ t(`study.cards.standing.${standing}`) }}</span>
    <span>{{ about }}</span>
  </p>
</template>

<style scoped>
.drawn-card {
  display: flex;
  height: min(480px, 58dvh);
  flex-direction: column;
  gap: 10px;
  padding: 16px;
}

.drawn-card__foot {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 4px 16px;
  padding: 0 20px 14px;
  font-size: 13px;
  color: var(--ink-muted);
}

.drawn-card__state {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-weight: 500;
  color: var(--ink);
}
</style>
