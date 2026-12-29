<script setup lang="ts">
import { useDocumentVisibility, useIntervalFn, useLocalStorage } from '@vueuse/core';
import { deckName } from '~/utils/ankiDeck';
import { ankiSearch, readAnkiSearch } from '~/utils/ankiSearch';

/** The words of an Anki with our add-on: they connect it, say in which decks the words are, and it sends them. */
const emit = defineEmits<{ brought: []; skip: [] }>();

const { t } = useI18n();
const addon = useAnkiAddon();
const { known, isLinked, names } = addon;
const { overview, loadOverview } = useVocabulary();

/** While their Anki is about to say something. It looks at the site as often. */
const LOOK_EVERY_MS = 3_000;
/** They are connecting it from here: the page that Anki opens for that brings them back. */
const connecting = useLocalStorage('nd-anki-welcome', 0, { writeDefaults: false });
const isReady = ref(false);
const failed = ref(false);
const empty = ref(false);
const saving = ref(false);
/** Once they have asked for their words: when the last ones came. */
const asked = ref<{ sent: number; counted: string | null } | null>(null);
const step = computed(() => {
  if (asked.value) return 'waiting';
  if (failed.value && !known.value) return 'failed';
  if (!isReady.value || !known.value) return 'loading';
  if (!isLinked.value) return 'connect';
  return names.value ? 'choose' : 'reading';
});

const config = computed(() => overview.value?.ankiConfig ?? null);
const counted = () => config.value?.last_refresh_at ?? null;
const sent = () => Math.max(0, ...addon.links.value.map(({ wordsAt }) => wordsAt ?? 0));

async function look() {
  failed.value = !(await addon.load());
  if (!asked.value || sent() === asked.value.sent) return;
  // They have been sent. It takes a moment more to find them in the dictionary.
  await loadOverview(true);
  if (!asked.value || counted() === asked.value.counted) return;
  asked.value = null;
  finish();
}
function finish() {
  const { known: old = 0, learning = 0 } = overview.value?.counts ?? {};
  empty.value = old + learning === 0;
  if (!empty.value) emit('brought');
}
const visibility = useDocumentVisibility();
const isExpected = computed(() => ['connect', 'reading', 'waiting'].includes(step.value));
const { pause, resume } = useIntervalFn(look, LOOK_EVERY_MS, { immediate: false });
watch(
  () => isExpected.value && visibility.value === 'visible',
  (now) => (now ? resume() : pause()),
);
// They come back from Anki, or from the page that it opened.
watch(visibility, (now) => {
  if (now === 'visible') void look();
});
async function start() {
  await Promise.all([look(), loadOverview()]);
  isReady.value = true;
}
onMounted(start);
watch(step, (now) => {
  connecting.value = now === 'connect' ? Date.now() : 0;
});
onBeforeUnmount(() => {
  connecting.value = 0;
});

/** The one they review most goes first. */
const decks = computed(() => {
  const { decks: all = [], main } = names.value ?? {};
  return [...all].sort((a, b) => Number(b === main) - Number(a === main));
});
const chosen = ref<string[]>([]);
watch(step, (now) => {
  if (now !== 'choose' || chosen.value.length) return;
  const before = readAnkiSearch(config.value?.decks_query ?? '').decks.filter((deck) => decks.value.includes(deck));
  const main = names.value?.main ?? (decks.value.length === 1 ? decks.value[0] : undefined);
  chosen.value = before.length || !main ? before : [main];
});
/** A deck brings the ones inside it. */
const isInside = (deck: string) => chosen.value.some((parent) => deck.startsWith(`${parent}::`));
function toggle(deck: string) {
  chosen.value = chosen.value.includes(deck)
    ? chosen.value.filter((one) => one !== deck)
    : [...chosen.value.filter((one) => !one.startsWith(`${deck}::`)), deck];
}

const root = useTemplateRef<HTMLElement>('root');
async function ask() {
  const last = { sent: sent(), counted: counted(), search: config.value?.decks_query };
  const decksQuery = ankiSearch({
    decks: chosen.value,
    type: '',
    written: '',
    withoutNew: true,
    withoutSuspended: true,
  });
  empty.value = false;
  saving.value = true;
  if (!addon.options.value.words) await addon.setOption('words', true);
  const isAsked = await addon.setWords({
    decksQuery,
    // In the notes that do not have this field, the add-on looks for the one with the word.
    wordField: config.value?.word_field ?? 'Expression',
    readingField: config.value?.reading_field ?? null,
    matureIntervalDays: config.value?.mature_interval_days ?? 21,
  });
  saving.value = false;
  if (!isAsked) return;
  // Asked for the same again, their Anki has nothing new to send.
  if (last.counted && last.search === decksQuery) {
    await loadOverview(true);
    return finish();
  }
  asked.value = last;
  await nextTick();
  root.value?.focus({ preventScroll: true });
}
</script>

<template>
  <div ref="root" class="addon" tabindex="-1" aria-live="polite">
    <template v-if="step === 'connect'">
      <StudyAnkiSteps />
      <p class="wait"><span class="nd-spinner" aria-hidden="true" />{{ t('study.new.connect.waiting') }}</p>
    </template>
    <template v-else-if="step === 'reading'">
      <p class="wait"><span class="nd-spinner" aria-hidden="true" />{{ t('ankiDeck.start.reading') }}</p>
      <small>{{ t('ankiDeck.start.readingAbout') }}</small>
    </template>
    <form v-else-if="step === 'choose'" @submit.prevent="ask">
      <fieldset>
        <legend>{{ t('welcome.whichDecks') }}</legend>
        <div class="decks">
          <label v-for="deck in decks" :key="deck">
            <input
              type="checkbox"
              :checked="chosen.includes(deck) || isInside(deck)"
              :disabled="isInside(deck)"
              @change="toggle(deck)"
            />
            {{ deckName(deck) }}
          </label>
        </div>
      </fieldset>
      <p v-if="empty" role="alert">{{ t('study.import.problem.empty') }}</p>
      <button type="submit" class="nd-btn-accent" :disabled="!chosen.length || saving">
        {{ t('welcome.bringWords') }}
      </button>
    </form>
    <template v-else-if="step === 'waiting'">
      <p class="wait"><span class="nd-spinner" aria-hidden="true" />{{ t('study.new.connect.waiting') }}</p>
      <small>{{ t('ankiAddon.vocabulary.saved') }}</small>
      <button type="button" class="nd-btn nd-study-btn" @click="emit('skip')">{{ t('welcome.withoutWaiting') }}</button>
    </template>
    <template v-else-if="step === 'failed'">
      <p>{{ t('study.review.loadFailed') }}</p>
      <button type="button" class="nd-btn nd-study-btn" @click="start">{{ t('study.review.retry') }}</button>
    </template>
    <span v-else class="nd-spinner" role="status" :aria-label="t('common.loading')" />
  </div>
</template>

<style scoped>
.addon,
form {
  display: grid;
  gap: 16px;
}
.addon {
  padding: 20px;
  outline: none;
}
.wait {
  display: flex;
  align-items: center;
  gap: 12px;
  font-weight: 600;
}
.nd-spinner {
  flex-shrink: 0;
}
small {
  font-size: 14px;
  color: var(--ink-muted);
}
.addon :deep(.anki-steps) {
  font-size: 15px;
}
.addon :where(.nd-btn-accent, .nd-study-btn) {
  min-height: 46px;
  font-size: 15px;
}
legend {
  margin-bottom: 10px;
  font-weight: 600;
}
/* Some have a hundred decks. */
.decks {
  max-height: 280px;
  overflow-y: auto;
  border: 1px solid var(--line);
  border-radius: 8px;
}
.decks label {
  display: flex;
  min-height: 46px;
  align-items: center;
  gap: 12px;
  padding: 8px 14px;
  overflow-wrap: anywhere;
  cursor: pointer;
}
.decks label + label {
  border-top: 1px solid var(--line);
}
.decks label:hover {
  background: var(--surface-hover);
}
input {
  width: 17px;
  height: 17px;
  flex: none;
  accent-color: var(--accent);
}
@media (max-width: 719px) {
  .addon {
    padding: 16px;
  }
}
</style>
