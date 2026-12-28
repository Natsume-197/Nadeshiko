<script setup lang="ts">
import { mdiBookOpenVariant, mdiCardsOutline } from '@mdi/js';
import { deckCards } from '~/utils/ankiDeck';
import type { AnkiCardDetail } from '~/utils/studyCards';

/** What a card of the reader's Anki shows in the list of their cards: as it looks there, or only its word while the card
 * is not here, and how it goes, as for one of here. */
const props = defineProps<{ detail: AnkiCardDetail; wordPath: string }>();
/** The card that they have here of its word. */
const emit = defineEmits<{ own: [key: string] }>();

const { t } = useI18n();
const { cardOrigin } = useRuntimeConfig().public;
const account = userStore();
const { play } = useSceneAudio();

const card = computed(() => (props.detail.drawn ? deckCards(props.detail.drawn, cardOrigin)[0] : undefined));
</script>

<template>
  <div class="card-window__side is-card">
    <section class="nd-study-box" :aria-label="t('study.cards.column.word')">
      <div v-if="card" class="in-anki" data-testid="study-card-in-anki">
        <StudyAnkiCard :card="card" revealed looking :label="detail.headword" :next="[]" :reader="Number(account.userId)" :keys="['escape', 'arrowleft', 'arrowright']" still @play="play([$event])" />
      </div>
      <div v-else class="in-anki__word" data-testid="study-card-in-anki-word">
        <h3 lang="ja">{{ detail.headword }}</h3>
        <p v-if="detail.reading && detail.reading !== detail.headword" class="in-anki__reading" lang="ja">{{ detail.reading }}</p>
        <p v-if="detail.meaning" class="in-anki__meaning">{{ detail.meaning }}</p>
        <p class="in-anki__note">{{ t('study.cards.inAnki.coming') }}</p>
      </div>
      <p class="in-anki__foot">
        <span class="in-anki__state" data-testid="study-card-state"><StudyCardsDot :standing="detail.standing" />{{ t(`study.cards.standing.${detail.standing}`) }}</span>
        <span>{{ t('ankiDeck.review.edit') }}</span>
      </p>
      <div class="card-window__actions">
        <NuxtLink :to="wordPath" target="_blank" data-testid="study-card-search"><UiBaseIcon :path="mdiBookOpenVariant" w="w-[18px]" h="h-[18px]" :size="18" />{{ t('study.cards.word.see') }}</NuxtLink>
        <button v-if="detail.own" type="button" data-testid="study-card-own" @click="emit('own', detail.own)"><UiBaseIcon :path="mdiCardsOutline" w="w-[18px]" h="h-[18px]" :size="18" />{{ t('study.cards.inAnki.own') }}</button>
      </div>
    </section>
  </div>
  <div class="card-window__side">
    <StudyCardsMemory :detail="detail" :schedule="detail.schedule" in-anki />
    <StudyCardsHistory v-if="detail.reviews.length > 0" :reviews="detail.reviews" in-anki />
  </div>
</template>

<style scoped>
.in-anki {
  display: flex;
  height: min(480px, 58dvh);
  flex-direction: column;
  gap: 10px;
  padding: 16px;
}

.in-anki__word {
  padding: 28px 20px 24px;
}

.in-anki__word h3 {
  font-size: 32px;
  font-weight: 700;
  line-height: 1.25;
  overflow-wrap: anywhere;
}

.in-anki__reading {
  font-size: 15px;
  color: var(--ink-muted);
}

.in-anki__meaning {
  margin-top: 8px;
  font-size: 16px;
  line-height: 1.5;
}

.in-anki__note {
  margin-top: 16px;
  font-size: 14px;
  color: var(--ink-muted);
}

.in-anki__foot {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 4px 16px;
  padding: 0 20px 14px;
  font-size: 13px;
  color: var(--ink-muted);
}

.in-anki__state {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-weight: 500;
  color: var(--ink);
}
</style>
