<script setup lang="ts">
import type { AnkiDeckNote } from '~/composables/useAnkiDeckNews';

/** What the reader should know of the decks of their Anki: why they give nothing, that nothing goes into them for now, and
 * that their cards are about to run out; and of one that left it, what is still to come. */
defineProps<{ notes: readonly AnkiDeckNote[]; busy: boolean }>();
const emit = defineEmits<{ resume: []; turnOn: []; leave: [] }>();

const { t } = useI18n();
const localePath = useLocalePath();
</script>

<template>
  <div class="anki-notes">
    <div v-for="{ id, title, about, action, canLeave } in notes" :key="id" class="anki-note" :data-testid="`anki-deck-${id}`">
      <div role="status">
        <p v-if="title" class="anki-note__title">{{ title }}</p>
        <p v-for="line in about" :key="line">{{ line }}</p>
      </div>
      <NuxtLink v-if="action === 'connect'" :to="localePath('/study/settings#anki')" class="nd-btn" data-testid="anki-deck-connect">{{ t('ankiDeck.alone.connect') }}</NuxtLink>
      <button v-else-if="action === 'resume'" type="button" class="nd-btn" :disabled="busy" data-testid="anki-deck-resume" @click="emit('resume')">
        {{ t('ankiDeck.resume') }}
      </button>
      <button v-else-if="action === 'fsrs'" type="button" class="nd-btn" :disabled="busy" data-testid="anki-deck-fsrs" @click="emit('turnOn')">
        {{ t('ankiDeck.turnOnFsrs') }}
      </button>
      <button v-if="canLeave" type="button" class="nd-btn" :disabled="busy" data-testid="anki-deck-leave" @click="emit('leave')">
        {{ t('ankiDeck.kept.leave') }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.anki-notes {
  display: grid;
  gap: 12px;
  font-size: 14px;
  line-height: 1.5;
  color: var(--ink-muted);
}

.anki-note {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px 24px;
}

.anki-note > div {
  min-width: min(100%, 260px);
  max-width: 76ch;
  flex: 1;
}

.anki-note__title {
  font-weight: 600;
  color: var(--ink);
}

.anki-note .nd-btn {
  height: 36px;
  border-radius: 8px;
  padding-inline: 14px;
  color: var(--ink);
}
</style>
