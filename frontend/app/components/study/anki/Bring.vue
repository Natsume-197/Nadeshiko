<script setup lang="ts">
import { mdiPlus } from '@mdi/js';
import { MAX_ANKI_DECKS } from '@brigadasos/nadeshiko-shared/ankiDeck';
import { useLocalStorage } from '@vueuse/core';
import { deckName } from '~/utils/ankiDeck';

/** How the decks of the reader's Anki come here. They connect it, once, and the one they review most comes by itself: only
 * turning FSRS on is asked, because it counts for all their decks. Any other is one press away. */
const { anki, justLinked } = defineProps<{
  anki: ReturnType<typeof useAnkiDeck>;
  /** They have said here that an Anki is theirs. It takes some seconds to hear it, and then it tells what decks it has. */
  justLinked?: boolean;
}>();
const emit = defineEmits<{ bring: [name: string] }>();

const { t } = useI18n();
const { known, decks, busy } = anki;
const { addon, step: state, main, offers, askAgain } = useAnkiOffers(anki, justLinked);

const A_DAY_MS = 86_400_000;
/** When they last read here how to connect their Anki. They do it on a page that Anki opens. */
const readHow = useLocalStorage('nd-anki-how', 0, { writeDefaults: false });
/** They connect it to review their decks, and not only for their notes. */
const isToReview = ref(justLinked && Date.now() - readHow.value < A_DAY_MS);
const step = computed(() => {
  if (state.value !== 'choose' || !isToReview.value || !main.value || decks.value.length > 0) return state.value;
  return known.value?.needsFsrs ? 'ask' : 'coming';
});

/** The one that was asked for, until the server has it. */
const asked = ref('');
function bring(name = '') {
  asked.value = name;
  emit('bring', name);
}
watch(
  step,
  (now) => {
    if (now === 'coming') bring(main.value);
    if (now !== 'connect') return;
    isToReview.value = true;
    readHow.value = Date.now();
  },
  { immediate: true },
);
watch(busy, (now) => {
  if (now) return;
  asked.value = '';
  // It is here. Or it could not come, and they pick one.
  isToReview.value = false;
});
</script>

<template>
  <div class="bring" aria-live="polite" data-testid="anki-deck-bring">
    <template v-if="step === 'choose'">
      <p class="bring__which">{{ t('ankiDeck.which') }}</p>
      <div class="bring__about" data-testid="anki-deck-yes-to">
        <p>{{ t('ankiDeck.writes') }}</p>
        <p v-if="known?.needsFsrs">{{ t('ankiDeck.turnsOnFsrs') }}</p>
      </div>
      <ul class="bring__decks" data-testid="anki-deck-names">
        <li v-for="{ name, about } in offers" :key="name">
          <button type="button" class="bring__deck" :disabled="busy" @click="bring(name)">
            <span><b>{{ deckName(name) }}</b><small v-if="about">{{ about }}</small></span>
            <span v-if="asked === name" class="nd-spinner" aria-hidden="true" />
            <UiBaseIcon v-else :path="mdiPlus" :size="22" />
          </button>
        </li>
      </ul>
    </template>
    <template v-else-if="step === 'ask' && main">
      <p class="bring__which">{{ deckName(main) }}</p>
      <p class="bring__about" data-testid="anki-deck-ask">{{ t('ankiDeck.blocked.fsrs') }}</p>
      <button type="button" class="nd-btn-accent bring__yes" :disabled="busy" data-testid="anki-deck-fsrs" @click="bring(main)">{{ t('ankiDeck.turnOnFsrs') }}</button>
    </template>
    <template v-else-if="step === 'connect'">
      <template v-if="addon.place">
        <p class="bring__which">{{ t('ankiDeck.connect') }}</p>
        <StudyAnkiSteps />
        <p class="bring__about">{{ t('ankiDeck.mainComes') }}</p>
      </template>
    </template>
    <template v-else-if="step === 'reading' || step === 'coming'">
      <p class="bring__wait"><span class="nd-spinner" aria-hidden="true" />{{ t('ankiDeck.start.reading') }}</p>
      <p class="bring__about">{{ t('ankiDeck.start.readingAbout') }}</p>
    </template>
    <p v-else-if="step === 'full'" data-testid="anki-deck-full">{{ t('ankiDeck.full', { count: MAX_ANKI_DECKS }) }}</p>
    <p v-else-if="step === 'none'" data-testid="anki-deck-none">{{ t('ankiDeck.allHere') }}</p>
    <template v-else-if="step === 'failed'">
      <p>{{ t('study.review.loadFailed') }}</p>
      <button type="button" class="nd-btn" @click="askAgain">{{ t('study.review.retry') }}</button>
    </template>
    <span v-else class="nd-spinner" role="status" :aria-label="t('study.loading')" />
  </div>
</template>

<style scoped>
.bring {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 12px;
  text-align: start;
}

.bring__which {
  font-size: 15px;
  font-weight: 600;
  color: var(--ink);
}

/* Some have a hundred decks. */
.bring__decks {
  width: 100%;
  max-height: 460px;
  overflow-y: auto;
}

.bring__decks > li + li {
  border-top: 1px solid var(--line-subtle);
}

.bring__deck {
  display: flex;
  width: 100%;
  min-height: 56px;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 8px 4px 8px 0;
  text-align: start;
}

.bring__deck b,
.bring__deck small {
  display: block;
}

.bring__deck b {
  font-size: 15px;
  font-weight: 600;
}

.bring__deck small {
  font-size: 13px;
  color: var(--ink-muted);
}

.bring__wait {
  display: flex;
  align-items: center;
  gap: 12px;
}

.bring__about {
  display: flex;
  max-width: 72ch;
  flex-direction: column;
  gap: 6px;
  font-size: 14px;
  line-height: 1.55;
  color: var(--ink-muted);
}

.bring__yes {
  min-height: 46px;
  padding-inline: 24px;
}
</style>
