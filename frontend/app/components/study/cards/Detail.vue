<script setup lang="ts">
import {
  mdiBookOpenVariant,
  mdiChevronLeft,
  mdiChevronRight,
  mdiFolderMoveOutline,
  mdiMovieOpenOutline,
  mdiPencilOutline,
  mdiSwapHorizontal,
} from '@mdi/js';
import type { CardActions } from '~/composables/useCardActions';
import { useCardChanges } from '~/composables/useCardChanges';
import type { CardDeck } from '~/composables/useCardDecks';
import type { CardDetails, CardInWindow } from '~/composables/useCardDetails';
import { framedOf } from '~/utils/ankiDeck';
import { apiErrorStatus, handleApiError } from '~/utils/apiError';
import { buildWordSearchPath } from '~/utils/routes';
import { isOfNoWord, type StudyScene } from '~/utils/study';
import {
  type AnkiCardDetail,
  type CardChange,
  type CardDetail,
  type CardInList,
  cardInBrief,
  type FoundWord,
  firstClickOnly,
  isForToday,
  isResting,
} from '~/utils/studyCards';

/** One card, over the list: what it shows, how well it is remembered, every answer it was given, and what can be done with
 * it. */
const props = defineProps<{
  cardKey: string | null;
  /** What the list says of it, which shows while the rest comes. A word to come has the deck that will give it. */
  row?: CardInList;
  details: CardDetails;
  actions: CardActions;
  decks: CardDeck[];
  /** It is a word to come, which has no card yet. */
  next?: boolean;
  /** Where it is in the list: "10 of 2,476". */
  place?: string;
  /** There are more of them that way. */
  before?: boolean;
  after?: boolean;
}>();
const emit = defineEmits<{
  act: [action: CardChange, key: string];
  deck: [id: number, key: string];
  /** Another one, by its key or by how far it is in the list. */
  open: [key: string];
  step: [by: -1 | 1];
  close: [];
}>();

const { t } = useI18n();
const { formatNumber } = useFormat();
const localePath = useLocalePath();
const { openDropdownId, isTokenTooltipOpen } = useDropdownState();
const { lookOf } = useCardChanges();
const { progress, changes } = props.actions;

const detail = shallowRef<CardDetail | null>(null);
/** The card is one of their Anki, where everything is done with it. */
const theirs = shallowRef<AnkiCardDetail | null>(null);
const trouble = ref<'gone' | 'failed' | null>(null);
const loading = ref(false);
/** Something is being done, or was, and the card on screen is still the one before it. */
const busy = computed(() => progress.value !== null || loading.value);
/** The dialog open over this one. */
const over = ref<'edit' | 'scenes' | 'word' | 'deck' | null>(null);
const saving = ref(false);
const card = computed(() => detail.value?.card ?? null);
/** As it is in Anki, for one that came from there and looks so. */
const framed = computed(() => card.value && framedOf(card.value));
const isWord = computed(() => card.value !== null && !card.value.kanji && !isOfNoWord(card.value));
let latest = 0;

function show(found: CardInWindow | null) {
  detail.value = found?.detail ?? null;
  theirs.value = found?.theirs ?? null;
  loading.value = false;
}
async function load() {
  const key = props.cardKey;
  const turn = ++latest;
  if (!key) return;
  trouble.value = null;
  const here = props.details.peek(key, props.next);
  if (here) return show(here);
  // The one before stays until this one is here.
  loading.value = true;
  try {
    const found = await props.details.read(key, props.next);
    if (turn === latest) show(found);
  } catch (error) {
    if (turn !== latest) return;
    show(null);
    trouble.value = apiErrorStatus(error) === 404 ? 'gone' : 'failed';
    if (trouble.value === 'failed') handleApiError('study:card-failed', error, { toastKey: false });
  }
}
watch([() => props.cardKey, changes], load);

const body = useTemplateRef<HTMLElement>('body');
watch(
  () => props.cardKey,
  (key) => {
    over.value = null;
    if (key) return;
    // The next one that opens has nothing to do with this one.
    detail.value = theirs.value = trouble.value = null;
  },
);
watch(
  () => card.value?.key ?? theirs.value?.key,
  () => body.value?.parentElement?.scrollTo?.({ top: 0 }),
  { flush: 'post' },
);

function step(event: KeyboardEvent) {
  const by = { ArrowLeft: -1, ArrowRight: 1 }[event.key] as -1 | 1 | undefined;
  if (!by || !props.cardKey || over.value || openDropdownId.value || isTokenTooltipOpen.value) return;
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  event.preventDefault();
  go(by);
}
const go = (by: -1 | 1) => (by < 0 ? props.before : props.after) && emit('step', by);
onMounted(() => document.addEventListener('keydown', step));
onBeforeUnmount(() => document.removeEventListener('keydown', step));

/** There is nothing else of it yet. */
const brief = computed(() => (props.row && !detail.value && !theirs.value ? cardInBrief(props.row) : null));
const standing = computed(() => detail.value?.standing ?? null);
const headword = computed(() => card.value?.word.headword ?? theirs.value?.headword ?? props.row?.headword);
const deckName = computed(() => props.decks.find(({ id }) => id === (card.value?.deck ?? props.row?.deck))?.name ?? '');
/** What its word brings besides the scene it shows. */
const hasScenes = computed(() => {
  if (!detail.value) return false;
  const { scenes, own, card: shown } = detail.value;
  return scenes > 0 || Boolean(own ?? shown.own ?? shown.scene);
});
const scenesText = computed(() => {
  const count = detail.value?.scenes ?? 0;
  return count > 1 ? t('study.cards.scenes.count', { count: formatNumber(count) }, count) : t('study.review.scene');
});

/** What is done most, in sight. */
const main = computed(() => {
  if (!detail.value) return [];
  if (card.value?.kanji && standing.value === 'next') return [];
  if (standing.value === 'removed') return [lookOf('restore')];
  if (standing.value === 'next') return [lookOf('known'), lookOf('ignore')];
  return [
    lookOf(isResting(detail.value) ? 'resume' : 'suspend'),
    ...(!isWord.value || standing.value === 'known' ? [] : [lookOf('known')]),
  ];
});
const isLive = computed(
  () =>
    standing.value !== null &&
    standing.value !== 'removed' &&
    standing.value !== 'next' &&
    detail.value?.addedFrom !== null,
);
const canRestart = computed(
  () => detail.value !== null && detail.value.reviews.length > 0 && detail.value.card.schedule.state !== 'new',
);

function act(action: CardChange) {
  if (card.value) emit('act', action, card.value.key);
}

/** Closes the dialog over this one once the change is saved. */
async function save(change: Parameters<CardActions['edit']>[1]) {
  if (!card.value) return;
  saving.value = true;
  if (await props.actions.edit(card.value.key, change)) over.value = null;
  saving.value = false;
}
const saveText = (change: { meaning: string | null; note: string | null; pinned: boolean }) => {
  const scene = change.pinned ? card.value?.scene : null;
  return save({ ...change, ...(scene ? { segment: scene.segment.publicId } : {}) });
};
const saveScene = (scene: StudyScene | 'own' | null) =>
  save(
    scene === null || scene === 'own'
      ? { pinned: false, own: scene === 'own' }
      : { segment: scene.segment.publicId, pinned: true },
  );

const move = async (word: FoundWord) => {
  if (card.value) await props.actions.move(card.value, word);
};
function toDeck(id: number) {
  over.value = null;
  if (card.value) emit('deck', id, card.value.key);
}

const wordPath = (query: string) => localePath(buildWordSearchPath(query));
const openWord = (query: string) => window.open(wordPath(query), '_blank', 'noopener');
</script>

<template>
  <StudyWindow
    :open="cardKey !== null"
    :title="place ?? ''"
    :label="headword ?? t('study.nav.browse')"
    size="card"
    :class="{ 'is-one': next || standing === 'next' }"
    data-testid="study-card"
    @click.capture="firstClickOnly"
    @close="emit('close')"
  >
    <template v-if="before || after" #side>
      <button type="button" class="nd-study-icon" :disabled="!before" :aria-label="t('study.cards.previous')" :title="t('study.cards.previous')" data-testid="study-card-previous" @click="go(-1)">
        <UiBaseIcon :path="mdiChevronLeft" w="w-6" h="h-6" :size="22" />
      </button>
      <button type="button" class="nd-study-icon" :disabled="!after" :aria-label="t('study.cards.next')" :title="t('study.cards.next')" data-testid="study-card-next" @click="go(1)">
        <UiBaseIcon :path="mdiChevronRight" w="w-6" h="h-6" :size="22" />
      </button>
    </template>

    <div v-if="trouble" class="card-window__wait" role="alert">
      <p>{{ t(trouble === 'gone' ? 'study.cards.gone' : 'study.review.loadFailed') }}</p>
      <button v-if="trouble === 'failed'" type="button" class="nd-btn nd-study-btn" @click="load">{{ t('study.review.retry') }}</button>
    </div>
    <div v-else-if="brief && row" class="card-window" :class="{ 'is-one': row.standing === 'next' }" aria-busy="true" data-testid="study-card-coming">
      <section class="nd-study-box">
        <StudyCardsFace :card="brief" :standing="row.standing" :deck="deckName" coming />
        <div class="card-window__actions"><span class="nd-study-bone" /></div>
      </section>
      <StudyHomeChartSkeleton v-if="row.standing !== 'next'" class="card-window__memory" />
    </div>
    <div v-else-if="!detail && !theirs" class="card-window__wait"><span class="nd-spinner" role="status" :aria-label="t('study.loading')" /></div>

    <div v-else ref="body" class="card-window" :class="{ 'is-one': standing === 'next', 'is-loading': loading }" :aria-busy="loading">
      <div v-if="detail && card" class="card-window__side is-card">
        <section class="nd-study-box card-window__card" :aria-label="t('study.cards.column.word')">
          <StudyKanjiCard v-if="card.kanji" :exercise="card.kanji" :scene="card.scene" revealed />
          <StudyCardsDrawn v-else-if="framed" :card="framed" :label="card.word.headword" :standing="detail.standing" :about="deckName" />
          <StudyCardsFace v-else :card="card"  :standing="detail.standing" :deck="deckName" @search="openWord" />
          <div class="card-window__actions">
            <button v-if="isLive && !card.kanji && !framed" type="button" :disabled="busy" data-testid="study-card-edit" @click="over = 'edit'">
              <UiBaseIcon :path="mdiPencilOutline" w="w-[18px]" h="h-[18px]" :size="18" />{{ t('study.review.edit') }}
            </button>
            <button v-if="isLive && !card.kanji && !framed && hasScenes" type="button" :disabled="busy" data-testid="study-card-scenes" @click="over = 'scenes'">
              <UiBaseIcon :path="mdiMovieOpenOutline" w="w-[18px]" h="h-[18px]" :size="18" />{{ scenesText }}
            </button>
            <button v-for="look in main" :key="look.action" type="button" :disabled="busy" :data-testid="`study-card-${look.action}`" @click="act(look.action)">
              <UiBaseIcon :path="look.icon" w="w-[18px]" h="h-[18px]" :size="18" />{{ look.name }}
            </button>
            <StudyMoreMenu id="nd-study-card-more" :label="t('study.review.more')" :disabled="busy" width="min-w-60" test-id="study-card-more">
              <StudyMenuItem v-if="!isOfNoWord(card)" :icon="mdiBookOpenVariant" :text="t('study.cards.word.see')" :to="wordPath(card.word.headword)" target="_blank" data-testid="study-card-search" />
              <StudyMenuItem v-if="isWord && standing === 'known' && !isLive" :icon="lookOf('ignore').icon" :text="lookOf('ignore').name" data-testid="study-card-ignore-word" @click="act('ignore')" />
              <template v-if="isLive">
                <StudyMenuItem v-if="decks.length > 1" :icon="mdiFolderMoveOutline" :text="t('study.cards.deck.action')" data-testid="study-card-deck" @click="over = 'deck'" />
                <StudyMenuItem v-if="isForToday(detail) && !isResting(detail)" :icon="lookOf('later').icon" :text="lookOf('later').name" data-testid="study-card-later" @click="act('later')" />
                <StudyMenuItem v-if="isWord" :icon="lookOf('ignore').icon" :text="lookOf('ignore').name" data-testid="study-card-ignore-word" @click="act('ignore')" />
                <StudyMenuItem v-if="isWord" :icon="mdiSwapHorizontal" :text="t('study.cards.word.action')" data-testid="study-card-move" @click="over = 'word'" />
                <StudyMenuItem v-if="canRestart" :icon="lookOf('restart').icon" :text="lookOf('restart').name" data-testid="study-card-restart" @click="act('restart')" />
                <hr class="nd-menu-divider" />
                <StudyMenuItem :icon="lookOf('remove').icon" :text="lookOf('remove').name" danger data-testid="study-card-remove" @click="act('remove')" />
              </template>
            </StudyMoreMenu>
          </div>
        </section>
      </div>
      <div v-if="detail && detail.standing !== 'next'" class="card-window__side">
        <StudyCardsMemory :detail="detail" :schedule="detail.card.schedule" :fixed="framed !== null" :busy="busy" @scenes="over = 'scenes'" />
        <StudyCardsHistory v-if="detail.reviews.length > 0" :key="detail.card.key" :reviews="detail.reviews" />
      </div>

      <StudyCardsInAnki v-if="theirs" :key="theirs.key" :detail="theirs" :word-path="wordPath(theirs.headword)" @own="emit('open', $event)" />
    </div>
  </StudyWindow>

  <template v-if="card">
    <StudyEditCard :open="over === 'edit'" :card="card" :saving="saving" @close="over = null" @save="saveText" />
    <StudyCardsScenePicker :open="over === 'scenes'" :card="card" :own="detail?.own" :saving="saving" @close="over = null" @choose="saveScene" />
    <StudyCardsDeckPicker :open="over === 'deck'" :decks="decks" :current="card.deck ?? undefined" @close="over = null" @choose="toDeck" />
    <StudyCardsWordPicker :open="over === 'word'" :card="card" :move="move" @close="over = null" />
  </template>
</template>

<style scoped>
.card-window__wait {
  display: flex;
  min-height: 100%;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 14px;
  padding: 24px;
  text-align: center;
  color: var(--ink-muted);
}

.card-window,
.card-window :deep(.card-window__side) {
  display: grid;
  min-width: 0;
  gap: 12px;
}

.card-window {
  grid-template-columns: minmax(0, 1fr);
}

.card-window.is-loading {
  opacity: 0.55;
  transition: opacity 0.15s ease 0.25s;
}

.card-window :deep(.nd-study-box) {
  overflow: hidden;
}

.card-window :deep(.card-window__actions) {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 10px;
  border-top: 1px solid var(--study-line);
}

.card-window :deep(.card-window__actions > :is(button, a)) {
  display: flex;
  min-width: 0;
  height: 36px;
  align-items: center;
  gap: 7px;
  padding-inline: 9px;
  border-radius: 8px;
  font-size: 14px;
  font-weight: 500;
  white-space: nowrap;
  color: var(--ink-muted);
}

.card-window :deep(.card-window__actions > :is(button, a):hover:not(:disabled)) {
  background: var(--surface-lift);
  color: var(--ink);
}

.card-window :deep(.card-window__actions > button:disabled) {
  opacity: 0.5;
}

/* While the card comes: as high as its buttons. */
.card-window__actions .nd-study-bone {
  width: 45%;
  margin: 11px 9px;
}

/* As high as the curve of the memory with its numbers. */
.card-window .card-window__memory {
  height: 334px;
}

.card-window :deep(.card-panel__head) {
  display: flex;
  min-height: 48px;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding-inline: 20px;
}

.card-window :deep(.card-panel__head h3) {
  font-size: 15px;
  font-weight: 600;
}

.card-window :deep(.card-panel__head p) {
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  color: var(--ink-muted);
}

.card-window :deep(.card-panel__head b) {
  font-size: 15px;
  font-weight: 600;
  color: var(--ink);
}

@media (min-width: 861px) {
  .card-window:not(.is-one) {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    align-items: start;
  }

  /* The card stays while the rest goes by. */
  .card-window:not(.is-one) :deep(.is-card) {
    position: sticky;
    top: 0;
  }
}

/* The names of what can be done go under their icons. */
@media (max-width: 720px) {
  .card-window :deep(.card-window__actions > :is(button, a)) {
    height: 48px;
    flex-direction: column;
    justify-content: center;
    gap: 2px;
    padding-inline: 6px;
    font-size: 12.5px;
  }
}

/* On a phone they are parts of the sheet, one after another. */
@media (max-width: 640px) {
  .card-window,
  .card-window :deep(.card-window__side) {
    gap: 0;
  }

  .card-window :deep(.nd-study-box) {
    border-radius: 0;
    background: none;
  }

  .card-window :deep(.nd-study-box + .nd-study-box),
  .card-window :deep(.card-window__side + .card-window__side) {
    border-top: 8px solid color-mix(in srgb, #000 28%, var(--background));
  }

  .card-window :deep(.card-window__actions) {
    padding: 6px 12px 10px;
  }

  .card-window :deep(.card-panel__head) {
    padding-top: 8px;
  }
}
</style>
