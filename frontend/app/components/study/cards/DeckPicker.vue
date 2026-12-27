<script setup lang="ts">
import type { CardDeck } from '~/composables/useCardDecks';

/** The deck some cards go to. */
defineProps<{
  open: boolean;
  decks: CardDeck[];
  /** The one they are in, when it is the same for all. */
  current?: number;
}>();
const emit = defineEmits<{ close: []; choose: [id: number] }>();

const { t } = useI18n();
</script>

<template>
  <StudyWindow :open="open" :title="t('study.cards.deck.action')" size="small" data-testid="study-deck-picker" @close="emit('close')">
    <ul class="deck-picker">
      <li v-for="deck in decks" :key="deck.id">
        <StudyMenuItem :text="deck.name" :chosen="deck.id === current" :disabled="deck.id === current || undefined" :data-testid="`study-to-deck-${deck.id}`" @click="emit('choose', deck.id)" />
      </li>
    </ul>
  </StudyWindow>
</template>

<style scoped>
.deck-picker {
  margin: -10px -12px;
}

.deck-picker .nd-menu-item {
  min-height: 44px;
  font-size: 15px;
  color: var(--ink);
}

.deck-picker .nd-menu-item:disabled {
  opacity: 1;
  cursor: default;
}

@media (max-width: 640px) {
  .deck-picker {
    margin: 0 -10px;
  }

  .deck-picker .nd-menu-item {
    min-height: 52px;
    font-size: 16px;
  }
}
</style>
