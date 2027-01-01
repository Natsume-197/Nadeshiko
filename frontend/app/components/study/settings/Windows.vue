<script setup lang="ts">
import { handleApiError } from '~/utils/apiError';
import { type StudyCard, type StudySettings, type StudySettingsPatch, studyApi } from '~/utils/study';
import { type CardPart, partName } from '~/utils/studyCardParts';
import type { Deck } from '~/utils/studyDecks';
import type { SettingPart } from '~/utils/studySettingParts';
import { glossLanguageFor } from '~/utils/wordCard';

/** The settings that need more than a line, in one window: from some of them there is a way on to another, and back. */
const props = defineProps<{
  study: ReturnType<typeof useStudy>;
  settings: StudySettings;
  decks: readonly Deck[];
  cards: number;
  studied: boolean;
  files: ReturnType<typeof useStudyExport>;
}>();

const FORM = 'nd-study-setting';
/** The ones that are only opened from another. */
type Step = SettingPart | 'dates' | 'pace' | 'rounds' | 'history';
const TITLES: Record<Exclude<Step, 'anki'>, string> = {
  card: 'study.card.title',
  days: 'study.settings.weekdays',
  advanced: 'study.settings.advanced',
  slipping: 'study.settings.slipping',
  keys: 'study.settings.keys',
  breaks: 'study.settings.breaks',
  data: 'study.export.title',
  dates: 'study.dates.title',
  pace: 'study.memory.numbers',
  rounds: 'study.rounds.title',
  history: 'study.history.ask',
};
/** What each of these ends with. */
const DONE: Partial<Record<Step, string>> = { dates: 'study.dates.apply', pace: 'study.edit.save', rounds: 'study.rounds.start', history: 'study.history.do' };

const { t, locale } = useI18n();
const offer = useActionToast();

/** The way to where they are. A number is a deck, with its own settings. All of it stays while the window closes. */
const steps = ref<Array<Step | number>>([]);
const isOpen = ref(false);
const newDeck = useNewDeck();
function openAnki() {
  isOpen.value = false;
  newDeck.value = { way: 'anki' };
}
const last = computed(() => steps.value.at(-1));
const step = computed(() => (typeof last.value === 'number' ? null : (last.value ?? null)));
const deck = computed(() => props.decks.find(({ id }) => id === last.value) ?? null);
/** The page of the settings of the cards. */
const cardPart = ref<CardPart | null>(null);
const title = computed(() => {
  if (deck.value) return deck.value.name;
  if (step.value === 'card' && cardPart.value) return t(partName(cardPart.value));
  if (step.value === 'anki') return 'Anki';
  return step.value ? t(TITLES[step.value]) : '';
});
const isReady = ref(false);
/** The next key they press is for one of the settings, or for the name of a profile: Escape leaves that, and not the
 * window. */
const isAskingKey = ref(false);

/** On to another one, or the first. */
function go(to: Step | number) {
  cardPart.value = null;
  steps.value = isOpen.value ? [...steps.value, to] : [to];
  isOpen.value = true;
}
const close = () => {
  isOpen.value = false;
};
function back() {
  if (cardPart.value) cardPart.value = null;
  else if (steps.value.length > 1) steps.value = steps.value.slice(0, -1);
  else close();
}
// Deleted somewhere else.
watch(
  () => typeof last.value === 'number' && !deck.value,
  (isGone) => isGone && back(),
);

const clearing = ref(false);
async function clearHistory() {
  clearing.value = true;
  const at = await props.study.forgetHistory();
  clearing.value = false;
  if (at === null) return;
  close();
  offer(t('study.history.done'), t('study.review.undo'), () => props.study.restoreHistory(at));
}

const save = (patch: StudySettingsPatch) => props.study.saveSettings(patch);
const hasOwnKeys = computed(() => Object.keys(props.settings.options.keys).length > 0);

const profiles = useCardProfiles({
  settings: () => props.settings,
  decks: () => props.study.summary.value?.decks ?? null,
  deck: () => undefined,
  save,
  assign: () => undefined,
});
/** One of their cards, for the settings to show what they do. */
const card = shallowRef<StudyCard | null>(null);
watch(step, async (now) => {
  if (card.value || now !== 'card') return;
  try {
    ({ card: card.value } = await studyApi.sample(glossLanguageFor(locale.value)));
  } catch (error) {
    handleApiError('study:sample-failed', error, { toastKey: false });
  }
});

defineExpose({ go });
</script>

<template>
  <StudyWindow
    :open="isOpen"
    :title="title"
    :size="deck || step === 'card' ? 'form' : 'list'"
    :back="steps.length > 1 || cardPart !== null"
    :close-on-escape="!isAskingKey"
    :data-step="deck ? 'deck' : step"
    data-testid="study-settings-window"
    @close="close"
    @back="back"
  >
    <StudyDecksSettings v-if="deck" :key="deck.id" :deck="deck" :settings="settings" @save="study.setDeckSettings(deck.id, $event)" />
    <template v-else-if="step === 'card'">
      <StudySettingsSample :card="card" :look="profiles.now.value.options" :part="cardPart" class="card-sample" />
      <StudyCardSettings v-model:page="cardPart" :profiles="profiles" :card="card" @writing="isAskingKey = $event" />
    </template>
    <StudySettingsDays v-else-if="step === 'days'" :settings="settings" :study="study" @save="save" @dates="go('dates')" />
    <StudySettingsAdvanced v-else-if="step === 'advanced'" :settings="settings" @save="save" @dates="go('dates')" @pace="go('pace')" />
    <StudySettingsSlipping v-else-if="step === 'slipping'" :settings="settings" @save="save" />
    <StudySettingsKeys v-else-if="step === 'keys'" :settings="settings" @save="save" @asking="isAskingKey = $event" />
    <StudySettingsBreaks v-else-if="step === 'breaks'" :settings="settings" @save="save" @rounds="go('rounds')" />
    <template v-else-if="step === 'anki'">
      <StudySettingsList>
        <StudySettingsDoor :name="t('study.new.anki.options')" data-testid="study-anki-options" @click="openAnki" />
      </StudySettingsList>
      <StudySettingsAnki :settings="settings" :decks="decks" @save="save" @deck="go" />
    </template>
    <StudySettingsData v-else-if="step === 'data'" :cards="cards" :studied="studied" :own="settings.options.own" :files="files" @history="go('history')" />
    <StudySettingsHistory v-else-if="step === 'history'" :form="FORM" :anki="decks.some(({ anki }) => anki !== null)" @forget="clearHistory" />
    <StudySettingsDates v-else-if="step === 'dates'" :settings="settings" :form="FORM" @ready="isReady = $event" @done="back" />
    <StudySettingsPace v-else-if="step === 'pace'" :settings="settings" :form="FORM" @save="save" @ready="isReady = $event" @done="back" />
    <StudySettingsRounds v-else-if="step === 'rounds'" :settings="settings" :form="FORM" @ready="isReady = $event" />

    <template v-if="step && DONE[step]" #foot>
      <button type="submit" :form="FORM" class="nd-btn-accent" :disabled="step === 'history' ? clearing : !isReady" data-testid="study-settings-done">{{ t(DONE[step] ?? '') }}</button>
    </template>
    <template v-else-if="step === 'keys' && hasOwnKeys" #foot>
      <button type="button" class="nd-btn nd-study-btn" data-testid="study-keys-usual" @click="save({ options: { keys: {} } })">{{ t('study.settings.keysUsual') }}</button>
    </template>
  </StudyWindow>
</template>

<style scoped>
.card-sample {
  margin-bottom: 20px;
}
</style>
