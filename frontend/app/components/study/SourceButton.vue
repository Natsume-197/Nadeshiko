<script setup lang="ts">
import { mdiCardsOutline } from '@mdi/js';
import type { SourceName } from '~/utils/study';

/** "Study these words" of a list, an episode, a show or a collection: which of them, and the deck that they go to. */
const props = defineProps<{ source: SourceName; label: string }>();

const { signedIn } = useStudyWords();
const newDeck = useNewDeck();
function open() {
  if (signedIn()) newDeck.value = { source: props.source };
}
</script>

<template>
  <button type="button" class="nd-btn text-ink" data-testid="study-source-button" @click="open">
    <UiBaseIcon :path="mdiCardsOutline" size="18" />{{ label }}
  </button>
</template>
