<script setup lang="ts">
import { mdiCogOutline, mdiFormatListBulleted, mdiPencilOutline, mdiPlus, mdiTrashCanOutline } from '@mdi/js';
import type { Deck } from '~/utils/studyDecks';

/** What can be done with a deck, besides studying it. */
defineProps<{ deck: Deck; busy: boolean }>();
const emit = defineEmits<{ settings: []; add: []; rename: []; remove: [] }>();

const { t } = useI18n();
const { formatNumber } = useFormat();
const localePath = useLocalePath();
</script>

<template>
  <StudyMoreMenu :id="`nd-study-deck-${deck.id}`" :label="t('study.decks.options', { name: deck.name })" :test-id="`study-deck-menu-${deck.id}`" :disabled="busy">
    <StudyMenuItem :icon="mdiCogOutline" :text="t('study.decks.settings')" data-testid="study-deck-settings" @click="emit('settings')" />
    <!-- How many their Anki has is told by its own list. -->
    <StudyMenuItem :icon="mdiFormatListBulleted" :text="t('study.decks.cards')" :end="deck.view ? undefined : formatNumber(deck.cards)" :to="localePath(`/study/cards?deck=${deck.id}`)" data-testid="study-deck-cards" />
    <StudyMenuItem :icon="mdiPlus" :text="t('study.source.add')" data-testid="study-deck-add" @click="emit('add')" />
    <StudyMenuItem :icon="mdiPencilOutline" :text="t('study.decks.rename')" data-testid="study-deck-rename" @click="emit('rename')" />
    <hr class="nd-menu-divider" />
    <StudyMenuItem :icon="mdiTrashCanOutline" :text="t('study.decks.delete')" danger data-testid="study-deck-delete" @click="emit('remove')" />
  </StudyMoreMenu>
</template>
