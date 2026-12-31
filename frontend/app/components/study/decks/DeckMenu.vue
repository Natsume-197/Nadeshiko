<script setup lang="ts">
import { mdiCogOutline, mdiFormatListBulleted, mdiPencilOutline, mdiPlus, mdiTrashCanOutline } from '@mdi/js';
import type { Deck } from '~/utils/studyDecks';

/** What can be done with a deck, besides studying it. `place` is where it stands among the others. */
defineProps<{
  deck: Deck;
  place: { at: number; of: number };
  busy: boolean;
  /** How many more new words can be asked for, once the ones of today are done. */
  more: number | null;
}>();
const emit = defineEmits<{ more: []; settings: []; add: []; rename: []; move: [to: number]; remove: [] }>();

const { t } = useI18n();
const { formatNumber } = useFormat();
const localePath = useLocalePath();
</script>

<template>
  <StudyMoreMenu :id="`nd-study-deck-${deck.id}`" :label="t('study.decks.options', { name: deck.name })" :test-id="`study-deck-menu-${deck.id}`" :disabled="busy">
    <StudyMenuItem v-if="more" :icon="mdiPlus" :text="t('study.end.more', { count: more })" data-testid="study-deck-more" @click="emit('more')" />
    <StudyMenuItem :icon="mdiCogOutline" :text="t('study.decks.settings')" data-testid="study-deck-settings" @click="emit('settings')" />
    <!-- How many their Anki has is told by its own list. -->
    <StudyMenuItem :icon="mdiFormatListBulleted" :text="t('study.decks.cards')" :end="deck.view ? undefined : formatNumber(deck.cards)" :to="localePath(`/study/cards?deck=${deck.id}`)" data-testid="study-deck-cards" />
    <StudyMenuItem :icon="mdiPlus" :text="t('study.source.add')" data-testid="study-deck-add" @click="emit('add')" />
    <StudyMenuItem :icon="mdiPencilOutline" :text="t('study.decks.rename')" data-testid="study-deck-rename" @click="emit('rename')" />
    <StudyDecksPlaceLines :place="place" test-id="study-deck" @move="emit('move', $event)" />
    <hr class="nd-menu-divider" />
    <StudyMenuItem :icon="mdiTrashCanOutline" :text="t('study.decks.delete')" danger data-testid="study-deck-delete" @click="emit('remove')" />
  </StudyMoreMenu>
</template>
