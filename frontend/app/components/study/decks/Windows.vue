<script setup lang="ts">
import { mdiCheckCircle } from '@mdi/js';
import type { AnkiDeckView } from '@brigadasos/nadeshiko-shared/ankiDeck';
import { DECK_NAME_LENGTH } from '@brigadasos/nadeshiko-shared/studyApi';
import { isMixed } from '~/composables/useSourceChoices';
import { type SourceOptions, sourceKey, type StudySettings, type StudySource, targetOf } from '~/utils/study';
import type { Deck } from '~/utils/studyDecks';

/** What is changed of a deck and of its sources in a window of its own: its settings, its name, the words of a source, and
 * what happens with its cards when it goes. */
const props = defineProps<{
  study: ReturnType<typeof useStudy>;
  actions: ReturnType<typeof useDeckActions>;
  decks: readonly Deck[];
  settings: StudySettings;
  /** Answers to a deck of their Anki that are not in it yet. */
  outside: (view: AnkiDeckView) => number;
}>();

const { t } = useI18n();
const { formatNumber } = useFormat();
const { sourceName } = useStudySourceName();

type What = 'settings' | 'rename' | 'remove' | 'source';
const open = ref<What | null>(null);
/** Whose it is. It stays while the window closes. */
const about = ref<number | null>(null);
const deck = computed(() => props.decks.find(({ id }) => id === about.value) ?? null);
const isOpen = (what: What) => open.value === what && deck.value !== null;
const close = () => {
  open.value = null;
};
function show(what: What, { id }: Deck) {
  about.value = id;
  open.value = what;
}

const name = ref('');
async function rename() {
  const [id, wanted] = [about.value, name.value.trim()];
  close();
  if (id !== null && wanted && wanted !== deck.value?.name) await props.study.renameDeck(id, wanted);
}

const others = computed(() => props.decks.filter(({ id }) => id !== about.value).map(({ id, name: label }) => ({ value: id, label })));
const isMoving = ref(false);
const moveTo = ref(0);
/** Its history goes too. */
const isForgetting = ref(false);
/** Words learned to maturity in this deck are forgotten too so the reader can start over. */
const isForgettingKnown = ref(false);
const deleting = ref(false);
const lost = computed(() => (deck.value?.view ? props.outside(deck.value.view) : 0));
const rest = computed(() => (deck.value ? deck.value.cards - deck.value.known : 0));
const canForgetKnown = computed(() => (deck.value?.known ?? 0) > 0 && !(isMoving.value && rest.value > 0));
function askRemove(one: Deck) {
  // With nothing to be lost there is nothing to ask, and it can be brought back.
  if (one.cards === 0 && one.anki === null) return void props.actions.deleteDeck(one, {});
  show('remove', one);
  moveTo.value = others.value[0]?.value ?? 0;
  isMoving.value = moveTo.value > 0;
  isForgetting.value = false;
  isForgettingKnown.value = false;
}
async function remove() {
  if (!deck.value) return;
  deleting.value = true;
  const isGone = await props.actions.deleteDeck(deck.value, {
    ...(isMoving.value && rest.value > 0 ? { moveTo: moveTo.value } : {}),
    ...(lost.value > 0 ? { lose: true } : {}),
    ...(isForgetting.value ? { forget: true } : {}),
    ...(canForgetKnown.value && isForgettingKnown.value ? { forgetKnown: true } : {}),
  });
  deleting.value = false;
  // What is still there says now what would be lost.
  if (isGone) close();
}

const source = shallowRef<StudySource | null>(null);
const options = ref<SourceOptions>();
/** A course of kana has a switch of its own, which is saved with the press: it shows what the deck has now. */
const kana = computed(() => deck.value?.sources.find(({ id, kana: has }) => has && id === source.value?.id) ?? null);
const write = (one: StudySource, isOn: boolean) => deck.value && props.study.setKanaWriting(deck.value.id, one.id, isOn);
const target = computed(() => (open.value === 'source' && source.value && !kana.value ? targetOf(source.value) : null));
const { counted, stateOf, retry } = useSourceCount(() => (target.value && options.value ? [{ ...target.value, options: options.value }] : []));
const mixed = computed(() =>
  deck.value ? isMixed(deck.value.settings.newOrder ?? props.settings.options.newOrder, deck.value.sources.length) : false,
);
function editSource(one: Deck, chosen: StudySource) {
  source.value = chosen;
  options.value = structuredClone(toRaw(chosen.options));
  show('source', one);
}
async function saveSource() {
  const [chosen, wanted] = [source.value, options.value];
  close();
  if (chosen && wanted) await props.study.setSourceOptions(chosen.id, wanted);
}

defineExpose({
  settings: (one: Deck) => show('settings', one),
  rename: (one: Deck) => {
    name.value = one.name;
    show('rename', one);
  },
  remove: askRemove,
  source: editSource,
});
</script>

<template>
  <StudyWindow :open="isOpen('settings')" :title="deck?.name ?? ''" data-testid="study-deck-settings-window" @close="close">
    <StudyDecksSettings v-if="deck" :deck="deck" :settings="settings" @save="study.setDeckSettings(deck.id, $event)" />
  </StudyWindow>

  <StudyWindow :open="isOpen('source')" :title="source ? sourceName(source) : ''" data-testid="study-source-window" @close="close">
    <StudySourceKana v-if="kana" :source="kana" @write="write(kana, $event)" />
    <StudySourceSettings v-else-if="source && options" v-model="options" :source="source" :counted="counted?.of.get(sourceKey(source)) ?? null" :mixed="mixed" :plus="study.summary.value?.plus ?? true" />
    <template v-if="!kana" #foot>
      <StudySourceCount :state="stateOf()" @retry="retry" />
      <button type="button" class="nd-btn-accent" :disabled="stateOf().empty" data-testid="study-source-save" @click="saveSource">{{ t('study.edit.save') }}</button>
    </template>
  </StudyWindow>

  <StudyWindow :open="isOpen('rename')" :title="t('study.decks.renameTitle')" size="small" data-testid="study-deck-rename-window" @close="close">
    <form id="nd-study-rename" @submit.prevent="rename">
      <input v-model="name" class="nd-input" :aria-label="t('study.decks.name')" :maxlength="DECK_NAME_LENGTH" autocomplete="off" data-autofocus data-testid="study-deck-name" />
    </form>
    <template #foot>
      <button type="submit" form="nd-study-rename" class="nd-btn-accent" :disabled="!name.trim()" data-testid="study-deck-name-save">{{ t('study.edit.save') }}</button>
    </template>
  </StudyWindow>

  <StudyWindow :open="isOpen('remove')" :title="t('study.decks.deleteTitle', { name: deck?.name ?? '' })" size="small" data-testid="study-deck-delete-window" @close="close">
    <div v-if="deck" class="deck-goes">
      <p v-if="deck.known > 0 && !(canForgetKnown && isForgettingKnown)" class="deck-goes__stays">
        <UiBaseIcon :path="mdiCheckCircle" w="w-[18px]" h="h-[18px]" :size="18" />
        <i18n-t keypath="study.decks.knownStay" :plural="deck.known" tag="span" scope="global">
          <template #count><b>{{ formatNumber(deck.known) }}</b></template>
        </i18n-t>
      </p>
      <p v-if="deck.anki !== null" class="deck-goes__stays">
        <UiBaseIcon :path="mdiCheckCircle" w="w-[18px]" h="h-[18px]" :size="18" />
        <span>{{ t('study.decks.ankiStays') }}</span>
      </p>
      <p v-if="lost > 0" class="deck-goes__lost" role="alert" data-testid="study-deck-lost">{{ t(deck.view?.onHold ? 'ankiDeck.hold.lose' : 'ankiDeck.lose', { count: formatNumber(lost) }, lost) }}</p>
      <div v-if="rest > 0" role="radiogroup" aria-labelledby="nd-study-deck-rest" class="deck-goes__rest">
        <p id="nd-study-deck-rest">{{ t(deck.known > 0 ? 'study.decks.others' : 'study.decks.itsWords', { count: formatNumber(rest) }, rest) }}</p>
        <StudyRadio v-if="others.length > 0" group="nd-study-deck-goes" :title="t('study.decks.moveTo')" :about="t('study.decks.moveToAbout')" :chosen="isMoving" data-testid="study-deck-move" @choose="isMoving = true">
          <StudySelect v-model="moveTo" :options="others" :name="t('study.decks.moveTo')" test-id="study-deck-move-to" @update:model-value="isMoving = true" />
        </StudyRadio>
        <StudyRadio group="nd-study-deck-goes" :title="t('study.decks.stop')" :about="t('study.decks.stopAbout')" :chosen="!isMoving" data-testid="study-deck-stop" @choose="isMoving = false" />
      </div>
      <StudyLine :name="t('study.decks.forget')" :about="t('study.decks.forgetAbout')" class="deck-goes__history">
        <StudySwitch v-model="isForgetting" :label="t('study.decks.forget')" data-testid="study-deck-forget" />
      </StudyLine>
      <StudyLine v-if="canForgetKnown" :name="t('study.decks.forgetKnown')" :about="t('study.decks.forgetKnownAbout')" class="deck-goes__history">
        <StudySwitch v-model="isForgettingKnown" :label="t('study.decks.forgetKnown')" data-testid="study-deck-forget-known" />
      </StudyLine>
    </div>
    <template #foot>
      <button type="button" class="nd-btn nd-study-btn" @click="close">{{ t('study.edit.cancel') }}</button>
      <button type="button" class="nd-btn-accent" :disabled="deleting" data-testid="study-deck-delete-go" @click="remove">{{ t('study.decks.delete') }}</button>
    </template>
  </StudyWindow>
</template>

<style scoped>
.deck-goes {
  display: grid;
  gap: 12px;
  font-size: 15px;
  line-height: 1.45;
}

.deck-goes__stays {
  display: flex;
  gap: 10px;
}

.deck-goes__stays > :first-child {
  margin-top: 2px;
  flex-shrink: 0;
  color: var(--study-due);
}

.deck-goes__lost {
  color: var(--danger);
}

.deck-goes__rest {
  display: grid;
  gap: 8px;
  margin-top: 12px;
}

.deck-goes .deck-goes__history {
  padding: 12px 0 0;
  border-top: 1px solid var(--study-line);
}

.deck-goes__rest > p {
  font-size: 13px;
  line-height: 20px;
  color: var(--ink-muted);
}
</style>
