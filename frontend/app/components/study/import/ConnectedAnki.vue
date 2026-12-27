<script setup lang="ts">
import type { AnkiCardsQuery } from '@brigadasos/nadeshiko-shared/ankiAddon';

/** Asking the Anki that has our add-on for the history of some decks. It sends it when it opens. */
const { t } = useI18n();
const addon = useAnkiAddon();
const anki = ankiStore();
const cards = ref<AnkiCardsQuery | null>(null);
const asking = ref(false);
/** The one whose names are here: the last that was open. */
const system = computed(() => addon.newest.value?.about.system);

async function ask() {
  if (!cards.value) return;
  asking.value = true;
  await addon.askHistory(cards.value);
  asking.value = false;
}
</script>

<template>
  <section v-if="addon.names.value" class="connected-anki" data-testid="study-import-addon">
    <h3>{{ t('study.import.addon.title') }}</h3>
    <p>{{ t('study.import.addon.about', { system }) }}</p>
    <UserAnkiAddonCards v-model="cards" :names="addon.names.value" :profile="anki.activeProfile" />
    <button type="button" class="nd-btn-accent" :disabled="!cards || asking" data-testid="study-import-addon-ask" @click="ask">
      {{ t('study.import.addon.button') }}
    </button>
  </section>
</template>

<style scoped>
.connected-anki {
  display: grid;
  justify-items: start;
  gap: 12px;
  padding-bottom: 20px;
  border-bottom: 1px solid var(--study-line);
}

.connected-anki > :deep(.anki-cards) {
  width: 100%;
}

.connected-anki h3 {
  font-size: 15px;
  font-weight: 600;
}

.connected-anki p {
  max-width: 70ch;
  font-size: 14px;
  line-height: 1.55;
  color: var(--ink-muted);
}

.connected-anki > button {
  height: 40px;
  padding-inline: 18px;
  border-radius: 10px;
  font-size: 14px;
}
</style>
