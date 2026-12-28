<script setup lang="ts">
import { deckName } from '~/utils/ankiDeck';

/** What follows on the same page when an Anki has just been connected: a deck of it comes, and its reader begins. */
const { t } = useI18n();
const { formatNumber } = useFormat();
const localePath = useLocalePath();
const anki = useAnkiDeck();
const { decks } = anki;
/** The last one they chose. */
const deck = computed(() => decks.value.at(-1) ?? null);
const { now, hold } = useAnkiDeckNews(() => deck.value, true);

const place = useTemplateRef<HTMLElement>('place');
/** One that can't come is of no use here: they pick again. */
const step = computed(() => (!deck.value || deck.value.status === 'blocked' ? 'choose' : deck.value.status));
const cards = computed(() => (deck.value ? deck.value.counts.due + deck.value.counts.fresh : 0));
anki.lookWhile(() => step.value === 'asked');

/** The deck of here that its cards go in. */
const { summary, load } = useStudy();
watch(
  () => deck.value?.status === 'ready',
  (isReady) => {
    if (isReady) void load();
  },
  { immediate: true },
);
const here = computed(() => summary.value?.decks.find(({ anki: id }) => id === deck.value?.id));
const review = computed(() => (here.value ? `/study/review?deck=${here.value.id}` : '/study/review'));

async function bring(name: string) {
  await anki.choose(name);
  await nextTick();
  place.value?.focus();
}
</script>

<template>
  <section ref="place" class="deck-start" tabindex="-1" data-testid="anki-deck-start-here">
    <div v-if="step === 'choose'" class="deck-start__card">
      <p v-if="deck && now" class="deck-start__blocked" data-testid="anki-deck-blocked">
        <strong>{{ deckName(deck.name) }}</strong> {{ now.about.join(' ') }}
      </p>
      <StudyAnkiBring :anki="anki" just-linked @bring="bring" />
    </div>
    <div v-else class="deck-start__card deck-start__card--quiet" aria-live="polite">
      <template v-if="step === 'ready'">
        <h2>{{ t('ankiDeck.start.ready') }}</h2>
        <p data-testid="anki-deck-start-today">
          {{ cards > 0 ? t('ankiDeck.start.today', { count: formatNumber(cards) }, cards) : t('study.end.nothing') }}
        </p>
        <NuxtLink :to="localePath(cards > 0 ? review : '/study')" class="nd-btn-accent" data-testid="anki-deck-begin">
          {{ cards > 0 ? t('study.today.start') : t('study.title') }}
        </NuxtLink>
      </template>
      <p v-else-if="step === 'paused'">{{ now?.title }}</p>
      <template v-else>
        <span class="nd-spinner" aria-hidden="true" />
        <p>{{ t('ankiDeck.start.preparing', { deck: deck ? deckName(deck.name) : '' }) }}</p>
        <p class="deck-start__about">{{ t('ankiDeck.start.preparingAbout') }}</p>
      </template>
    </div>

    <p v-if="hold" class="deck-start__about" data-testid="anki-deck-start-hold">
      <strong>{{ hold.title }}</strong> {{ hold.about.join(' ') }}
    </p>
    <p v-else-if="step === 'ready'" class="deck-start__about">{{ t('ankiDeck.start.after') }}</p>
    <NuxtLink :to="localePath(step === 'choose' ? '/tools/anki' : '/study/settings#anki')" class="deck-start__other" data-testid="anki-deck-other">
      {{ step === 'choose' ? t('ankiDeck.start.notNow') : t('ankiDeck.settings') }}
    </NuxtLink>
  </section>
</template>

<style scoped>
.deck-start {
  display: flex;
  width: 100%;
  flex-direction: column;
  align-items: center;
  gap: 16px;
  outline: none;
}

.deck-start__card {
  display: flex;
  width: 100%;
  flex-direction: column;
  gap: 14px;
  padding: 18px 20px 20px;
  border: 1px solid var(--line-subtle);
  border-radius: 12px;
  background: var(--card-background);
  overflow-wrap: anywhere;
}

.deck-start__card--quiet {
  align-items: center;
  gap: 8px;
  padding-block: 24px;
}

.deck-start h2 {
  font-size: 18px;
  font-weight: 700;
}

.deck-start__blocked {
  font-size: 14px;
  line-height: 1.55;
  text-align: start;
}

.deck-start__about {
  font-size: 14px;
  line-height: 1.55;
  color: var(--ink-muted);
}

.deck-start__other {
  display: inline-flex;
  min-height: 44px;
  align-items: center;
  font-size: 14px;
  color: var(--ink-muted);
  text-decoration: underline;
  text-underline-offset: 3px;
}

.deck-start__card > .nd-btn-accent {
  min-height: 44px;
  margin-top: 8px;
  padding-inline: 28px;
}
</style>
