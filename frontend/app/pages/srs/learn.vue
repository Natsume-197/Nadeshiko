<script setup lang="ts">
import {
  mdiCalendarArrowRight,
  mdiCardsOutline,
  mdiCheckAll,
  mdiCloudOffOutline,
  mdiCogOutline,
  mdiEraser,
  mdiEyeOffOutline,
  mdiFlagCheckered,
  mdiImageRefreshOutline,
  mdiKeyboardOutline,
  mdiMagnify,
  mdiMovieOpenOutline,
  mdiPauseCircleOutline,
  mdiPencilOutline,
  mdiTrashCanOutline,
  mdiVolumeHigh,
} from '@mdi/js';
import { RATING_FAILED, type StudyRating } from '@brigadasos/nadeshiko-shared/study';
import type { SearchResult } from '~/types/search';
import { useCardClock } from '~/composables/useCardClock';
import { useCardProfiles } from '~/composables/useCardProfiles';
import { takeFirstCards } from '~/composables/useFirstCards';
import { patiently } from '~/composables/useReviewSession';
import { usePlayerStore } from '~/stores/player';
import { allSounds, deckSounds, type FramedCard, framedOf, isDeckCard } from '~/utils/ankiDeck';
import { handleApiError } from '~/utils/apiError';
import { dragOf } from '~/utils/cardDrag';
import { posthog } from '~/utils/posthogClient';
import { buildWordSearchPath } from '~/utils/routes';
import {
  type CardAction,
  isOfNoWord,
  neededFor,
  sceneResult,
  sceneSound,
  soundsOf,
  type StudyCard,
  type StudyScene,
  type StudySettings,
  wordSound,
} from '~/utils/study';
import { TEXT_SCALE } from '~/utils/studyCardFace';
import { type CardPart, partName } from '~/utils/studyCardParts';
import { readId } from '~/utils/studyCards';
import { canStudyToday } from '~/utils/studyDecks';
import { keysInUse } from '~/utils/studyKeys';
import { glossLanguageFor } from '~/utils/wordCard';

definePageMeta({
  layout: 'review',
  robots: false,
  middleware: ['study-reader', 'locale-preference'],
});

/** The next cards that have their sounds here before they show, and their pictures: those of ours have more of both. */
const AHEAD = 8;
const WORDS_AHEAD = 3;

const { t, locale } = useI18n();
const { fullPath, query } = useRoute();
const { deck, ahead } = query;
const router = useRouter();
const localePath = useLocalePath();
const account = userStore();
const reader = Number(account.userId);
const player = usePlayerStore();

useSeoMeta({ title: () => t('study.title') });

const start = useStudy();
const { loadOverview } = useVocabulary();
/** The only deck to study. Whether it has cards of their Anki is known when they come from the start page. */
const only = readId(deck) ?? undefined;
const deckHere = start.summary.value?.decks.find(({ id }) => id === only);
const rounds = useStudyRounds();
const behind = useHomeBehind(start, () => mayGo());
const session = useStudySession({
  reader,
  locale: () => glossLanguageFor(locale.value),
  ahead: Number(ahead) || undefined,
  deck: only,
  hasAnki: deckHere?.anki !== null,
  rounds: rounds.session,
  home: behind.ready,
  first: takeFirstCards(account.userId, fullPath),
  // How much of each title they know is counted again wherever it shows next.
  learned: () => void loadOverview(true),
});
/** Tomorrow's cards are no part of them. */
const round = computed(() => (ahead !== undefined ? null : rounds.view.value));
const { status, current, card, ankiCard, settings, cardSettings, summary, ankiDeck, answers, progress, history, tooLate } = session;
const { lastAction, unsent, busy, isWrappingUp, canWrapUp } = session;

/** The card on the table when Anki says how it looks: one of a deck of theirs there, or one of here that came from it. */
const framed = computed<FramedCard | null>((before) => {
  const now = current.value && framedOf(current.value);
  // Something else about it changed, and its frame would draw it again.
  return now && before?.key === now.key && before.schedule === now.schedule ? before : now;
});
/** The one on the table when what it shows can be changed: not one of those, nor one that this device keeps, which has
 * nobody to tell. */
const changeable = computed(() => (card.value?.kept || card.value?.drawn ? null : card.value));
/** It is of a word, which they may know already. */
const isWord = computed(() => card.value !== null && !card.value.kanji && !isOfNoWord(card.value));

const options = computed(() => settings.value?.options ?? null);
/** The same with what the deck of the card changes. */
const look = computed(() => cardSettings.value?.options ?? null);
const audio = useSceneAudio(() => look.value?.soundSpeed ?? 1);

/** The settings of the cards, in a window beside the one on the table. */
const wantsChange = ref(false);
const part = ref<CardPart | null>(null);
const folded = ref(false);
const isChanging = computed(() => wantsChange.value && changeable.value !== null);
const isBeside = computed(() => isChanging.value && !folded.value);
/** The page of the front is open for a card that has one to change. */
const isAtFront = computed(() => isBeside.value && part.value === 'front' && !card.value?.kanji);
/** The answer is in sight. While they change what the front has, it is the front that shows, and the session waits. */
const revealed = computed(() => session.revealed.value && !isAtFront.value);
const asItShows = { ...session, revealed };

const profiles = useCardProfiles({
  settings: () => settings.value as StudySettings,
  decks: () => start.summary.value?.decks ?? null,
  deck: () => (typeof card.value?.deck === 'number' ? { id: card.value.deck, profile: session.profileIn(card.value.deck) } : null),
  save(patch) {
    start.settings.value = settings.value;
    return start.saveSettings(patch);
  },
  async assign(id, profile) {
    session.changeProfile(id, profile);
    if (await start.setDeckSettings(id, { profile })) return;
    const theirs = start.summary.value?.decks.find((one) => one.id === id);
    if (theirs) session.changeProfile(id, theirs.settings.profile ?? null);
  },
});
watch(start.settings, (now) => now && session.changeSettings(now), { flush: 'sync' });
/** A picture that is still to come with the answer, or that is covered, does not show there before. */
const cardInSight = computed(() => (session.revealed.value || look.value?.picture === 'front' ? card.value : null));
const form = useTemplateRef<{ cancel: () => boolean }>('form');
function openChange() {
  part.value = null;
  folded.value = false;
  wantsChange.value = true;
  // The names of the decks.
  if (!start.summary.value) void start.load();
}
function stepBack() {
  if (form.value?.cancel()) return;
  if (part.value && !folded.value) part.value = null;
  else wantsChange.value = false;
}
const { templateOf } = useCardTemplates();
/** The designs of the community come from another site, which the cards of this device do without. A card that came with
 * its own keeps it. */
const isDrawn = (one: StudyCard) => !one.kanji && !one.kept && !one.drawn;
const chosen = computed(() => templateOf(look.value?.template));
const template = computed(() => (card.value && isDrawn(card.value) ? chosen.value : null));
/** Our own card on the table: the reader's choice, or because the template they chose did not come out. */
const ours = ref(false);
const nextCards = shallowRef<StudyCard[]>([]);
const nextToDraw = computed(() => nextCards.value.filter((next) => !next.kanji).map(session.forElsewhere));
const keys = computed(() => keysInUse(options.value?.keys));
const nextFramed = shallowRef<FramedCard[]>([]);
/** The cards in the frames that draw them, one of the template and one of Anki. While it is another card that is on the
 * table, the last one or the first to come: the frame waits for the next one, ready. */
const templateCard = shallowRef<StudyCard | null>(null);
const drawnCard = computed(() => templateCard.value && session.forElsewhere(templateCard.value));
const framedCard = shallowRef<FramedCard | null>(null);
const context = shallowRef<SearchResult | null>(null);
const editing = ref(false);
const atNote = ref(false);
const picking = ref(false);
const saving = ref(false);
const helping = ref(false);
const message = ref('');
/** The last answer, for the next card to show it. */
const said = ref<{ id: number; rating: StudyRating } | null>(null);

const cardLabel = computed(() =>
  t('study.review.cardOf', { number: progress.value.done + 1, total: progress.value.total }),
);
const actionMessage = computed(() =>
  lastAction.value ? t(`study.review.did.${lastAction.value.action}`, { word: lastAction.value.word }) : '',
);

/** What sounds by itself with a side of the card on the table. */
function heardOn(side: 'front' | 'back'): string[] {
  if (framed.value) {
    return ankiCard.value?.rules.autoplay === false ? [] : deckSounds(framed.value, side === 'front' ? 'q' : 'a');
  }
  if (card.value?.kanji && side === 'front') return [];
  return card.value && look.value ? soundsOf(card.value, side, look.value) : [];
}
const frontSounds = computed(() => heardOn('front'));
/** All there is to hear of a card as Anki draws it. With the answer, the question's come first, as there. */
const framedSounds = computed(() =>
  framed.value ? [...deckSounds(framed.value, 'q'), ...(revealed.value ? deckSounds(framed.value, 'a') : [])] : [],
);

const playScene = () => audio.play(card.value && sceneSound(card.value));
/** Before the answer, only what the front has to say. */
function replay() {
  if (framed.value) audio.play(framedSounds.value);
  else if (revealed.value || card.value?.kanji?.skill === 'writing') playScene();
  else audio.play(frontSounds.value);
}
function playWord() {
  const sound = card.value && !framed.value && wordSound(card.value);
  if (sound && (revealed.value || frontSounds.value.includes(sound))) audio.play(sound);
}
const isPlaying = computed(
  () =>
    audio.playing.value &&
    (!revealed.value || (card.value !== null && audio.sounding.value === sceneSound(card.value))),
);

function reveal() {
  if (revealed.value) return;
  if (isAtFront.value) part.value = null;
  if (session.revealed.value) return;
  session.reveal();
  message.value = '';
  if (!framed.value) return audio.goOnWith(heardOn('back'));
  // Anki stops the question to say the answer.
  audio.stop();
  audio.play(heardOn('back'));
}

function answer(given: StudyRating) {
  if (clock.justShown()) return;
  const rating = clock.late.value ? RATING_FAILED : given;
  audio.stop();
  if (options.value?.vibrate) navigator.vibrate?.(rating === RATING_FAILED ? [20, 60, 20] : 20);
  const before = answers.value;
  session.answer(rating);
  if (answers.value > before) said.value = { id: answers.value, rating };
}

watch(current, () => {
  const next = session.nextCards(AHEAD);
  nextCards.value = next.filter((one): one is StudyCard => !isDeckCard(one) && !one.drawn).slice(0, WORDS_AHEAD);
  nextFramed.value = next.flatMap((one) => framedOf(one) ?? []);
  const own = [...(card.value ? [card.value] : []), ...nextCards.value].filter(isDrawn);
  if (template.value || !templateCard.value) templateCard.value = own[0] ?? null;
  framedCard.value = framed.value ?? framedCard.value ?? nextFramed.value[0] ?? null;
  const { pictures, words } = neededFor(look.value ?? {});
  audio.preload(nextCards.value, {
    pictures: pictures && chosen.value === null,
    words,
    others: nextFramed.value.flatMap(allSounds),
  });
  // Refused before the first tap on a phone: the button is there for that.
  if (!revealed.value) audio.play(frontSounds.value);
});
watch(
  () => current.value?.key,
  () => {
    message.value = '';
  },
);
// Another design is for the card on the table too, whatever came of the one before.
watch(chosen, () => {
  ours.value = false;
  if (card.value && isDrawn(card.value)) templateCard.value = card.value;
});

async function run(action: () => Promise<unknown>) {
  try {
    await action();
  } catch (error) {
    handleApiError('study:review-action-failed', error);
  }
}

const undo = () => {
  // On its way out: the start page has it.
  if (isLeaving.value) return;
  audio.stop();
  said.value = null;
  return run(session.undo);
};
function leave() {
  audio.stop();
  session.leave();
}

/** Whether there are scenes of ours to choose from. With one of their own nobody knows until they are asked for. */
const hasScenes = (card: StudyCard | null) => Boolean(card?.scene || card?.own);

const changeScene = () =>
  run(async () => {
    if (!revealed.value || !hasScenes(changeable.value)) return;
    const changed = await session.changeScene();
    if (changed === null) return;
    posthog.capture('study_scene_changed', { found: changed });
    if (changed) playScene();
    else message.value = t('study.review.noOtherScene');
  });

const act = (action: CardAction) => {
  if (!isWord.value && (action === 'known' || action === 'ignore')) return;
  if (status.value !== 'card' || !card.value || card.value.kept) return;
  audio.stop();
  said.value = null;
  posthog.capture('study_card_action', { action });
  session.act(action);
};

function openContext() {
  const scene = changeable.value?.scene;
  if (!revealed.value || !scene) return;
  audio.stop();
  context.value = sceneResult(scene);
}
function closeContext() {
  context.value = null;
  player.hidePlayer();
}

const openEdit = (note = false) => {
  if (!revealed.value || !changeable.value || changeable.value.kanji) return;
  atNote.value = note;
  editing.value = true;
};
/** Saves what a dialog changed on the card, and closes it. */
const save = (change: () => Promise<void>) =>
  run(async () => {
    saving.value = true;
    try {
      await change();
      session.dismissHelp();
      editing.value = false;
      picking.value = false;
    } finally {
      saving.value = false;
    }
  });
const saveEdit = (change: { meaning: string | null; note: string | null; pinned: boolean }) =>
  save(() => session.edit(change));

function openScenes() {
  audio.stop();
  picking.value = true;
}
const keepScene = (scene: StudyScene | 'own' | null) =>
  save(async () => {
    if (scene === null || scene === 'own') return session.edit({ pinned: false, own: scene === 'own' });
    await session.keepScene(scene);
    message.value = t('study.slipping.kept');
  });

/** In a new tab: the session stays where it was. */
function openWord(query: string) {
  window.open(localePath(buildWordSearchPath(query)), '_blank', 'noopener');
}

const exit = () => router.push(localePath('/srs'));

useReviewKeys(
  {
    active: () => status.value === 'card',
    revealed: () => revealed.value,
    buttons: () => options.value?.buttons ?? 2,
    keys: () => options.value?.keys,
  },
  {
    reveal,
    answer,
    undo: () => void undo(),
    replay,
    word: playWord,
    scene: () => void changeScene(),
    context: openContext,
    edit: () => openEdit(),
    later: () => act('later'),
    suspend: () => act('suspend'),
    known: () => act('known'),
    exit: () => void exit(),
    help: () => {
      helping.value = true;
    },
  },
);

const { isAnyModalOpen } = useModalState();
const { openDropdownId, isTokenTooltipOpen } = useDropdownState();
const isHelped = computed(() => status.value === 'card' && revealed.value && card.value?.slipping === true);
const clock = useCardClock({
  card: () =>
    status.value === 'card' && current.value
      ? `${current.value.key}:${current.value.schedule.reps}:${answers.value}`
      : null,
  isNew: () => current.value?.schedule.state === 'new',
  revealed: () => session.revealed.value,
  options: () => options.value,
  held: () =>
    isBeside.value ||
    isAnyModalOpen.value ||
    openDropdownId.value !== null ||
    isTokenTooltipOpen.value ||
    isHelped.value ||
    busy.value ||
    session.changingScene.value ||
    audio.playing.value,
  reveal,
  fail: () => answer(RATING_FAILED),
  nobody() {
    audio.stop();
    session.waitForReader();
  },
});

/** With the time over there is nothing to choose, and dragging would seem to. */
const drag = computed(() => (options.value && !clock.late.value ? dragOf(options.value) : undefined));

/** Answers already in an event: the end can be reached again after "Undo" or ten more words. */
let counted = 0;
watch(status, (value, before) => {
  const isFresh = before === 'loading' || (before === 'rest' && unsent.value === 0);
  if (options.value?.rounds && isFresh) void rounds.refresh();
  if (value === 'card' && before === 'loading') {
    posthog.capture('study_session_started', { cards: progress.value.total - progress.value.done, anki: session.hasAnki() });
  }
  const given = answers.value - counted;
  if (value !== 'done' || given <= 0) return;
  posthog.capture('study_session_finished', { answers: given });
  counted += given;
});

const { keep } = useSessionUndo();
keep(null, fullPath);
/** With everything saved there is nothing more to see here: the start page says what comes next. When that page says that
 * there are cards and none came, it is better to stay than to seem to do nothing. */
const isOver = computed(() => {
  if (status.value !== 'done' || !summary.value || unsent.value > 0) return false;
  return history.value.length > 0 || !canStudyToday(summary.value, settings.value, ankiDeck.value?.decks ?? [], Date.now());
});
watch(isOver, (over) => {
  if (!over) return;
  keep(session.lastDone(), fullPath);
  void router.replace(localePath('/srs'));
});

/** With so few cards left, the end is near. */
const FEW_LEFT = 5;
/** So long (ms) without another answer, they may be about to leave it there. */
const PAUSE_MS = 6_000;
let catchingUp: Promise<void> | null = null;
/** They may go to the start page now. In the middle of a session it is not worked out at each answer. */
function mayGo(): boolean {
  if (catchingUp || status.value !== 'card') return true;
  const { done, total } = progress.value;
  return Math.min(total - done, isWrappingUp.value ? session.toWrapUp.value : total) <= FEW_LEFT;
}
/** Has the start page ready behind this one, with all that was done here. */
function catchUp(): Promise<void> {
  if (behind.isReady()) return Promise.resolve();
  // What is sent now already asks for it.
  catchingUp ??= Promise.resolve()
    .then(session.send)
    // Without one of the answers it would pass for how everything is now.
    .then(async () => {
      if (unsent.value === 0) await behind.ready();
    })
    .catch(() => {})
    .finally(() => {
      catchingUp = null;
    });
  return catchingUp;
}
let pause: ReturnType<typeof setTimeout> | undefined;
onBeforeUnmount(() => clearTimeout(pause));
watch(unsent, (waiting) => {
  clearTimeout(pause);
  // At the end the session asks by itself.
  if (waiting > 0 || status.value === 'waiting') return;
  // Two answers that went at once, to two places, do not have each other.
  if (mayGo()) void catchUp();
  else pause = setTimeout(catchUp, PAUSE_MS);
});
/** They have had enough, and the start page is still to have what they did last. */
const isGoing = ref(false);
const isLeaving = computed(() => isOver.value || isGoing.value);
/** Nobody sees it before it does, unless the server takes too long. */
onBeforeRouteLeave(async ({ path }) => {
  if (path !== localePath('/srs') || behind.isReady()) return;
  isGoing.value = true;
  // What was being read as they pressed the button may be from before their last answer.
  await patiently(catchUp().then(catchUp), session.patience());
});
</script>

<template>
  <div class="review-page" :class="{ 'is-changing': isChanging, 'is-folded': folded }">
    <StudySessionShell
      :session="asItShows"
      :title="t('study.title')"
      :buttons="options?.buttons ?? 2"
      :framed="framed !== null || (template !== null && !ours)"
      :wide="session.hasAnki() || framedCard !== null"
      :kept="card?.kept"
      :hide-waits="options?.waits === false"
      :clock="options?.clock"
      :late="clock.late.value"
      :round="round"
      :said="said"
      :leaving="isLeaving"
      @exiting="catchUp"
      @reveal="reveal"
      @answer="answer"
      @undo="undo"
    >
      <template #menu>
        <!-- With the cards of this device there is nobody to ask for most of it. -->
        <StudyMenuItem v-if="framed" :icon="mdiVolumeHigh" :text="t('ankiDeck.review.replay')" :disabled="framedSounds.length === 0 || undefined" data-testid="anki-deck-replay" @click="replay()" />
        <StudyMenuItem v-if="card && !card.kept && isWord" :icon="mdiCheckAll" :text="t('study.review.known')" :disabled="busy || undefined" data-testid="study-known" @click="act('known')" />
        <StudyMenuItem v-if="card && !card.kept && isWord" :icon="mdiEyeOffOutline" :text="t('study.review.ignore')" :disabled="busy || undefined" data-testid="study-ignore" @click="act('ignore')" />
        <template v-if="revealed && card && !card.kept">
          <StudyMenuItem v-if="hasScenes(changeable)" :icon="mdiImageRefreshOutline" :text="t('study.review.anotherScene')" :disabled="session.changingScene.value || undefined" data-testid="study-another-scene" @click="changeScene" />
          <StudyMenuItem v-if="changeable?.scene" :icon="mdiMovieOpenOutline" :text="t('study.review.context')" data-testid="study-context" @click="openContext" />
          <StudyMenuItem v-if="!isOfNoWord(card)" :icon="mdiMagnify" :text="t('study.review.openWord')" data-testid="study-open-word" @click="openWord(card.word.headword)" />
        </template>
        <hr v-if="framed || (card && !card.kept && (isWord || revealed))" class="nd-menu-divider" />
        <StudyMenuItem v-if="revealed && changeable && !changeable.kanji" :icon="mdiPencilOutline" :text="t('study.review.edit')" data-testid="study-edit-open" @click="openEdit()" />
        <StudyMenuItem v-if="card && !card.kept && card.schedule.state !== 'new'" :icon="mdiEraser" :text="t('study.review.restart')" data-testid="study-restart" @click="act('restart')" />
        <StudyMenuItem v-if="card && !card.kept" :icon="mdiCalendarArrowRight" :text="t('study.later.action')" data-testid="study-later" @click="act('later')" />
        <StudyMenuItem v-if="card && !card.kept" :icon="mdiPauseCircleOutline" :text="t(isOfNoWord(card) ? 'study.source.pause' : 'study.review.suspend')" data-testid="study-suspend" @click="act('suspend')" />
        <StudyMenuItem
          v-if="status === 'card'"
          :icon="mdiFlagCheckered"
          :text="t(isWrappingUp ? 'study.review.wrapUp.cancel' : 'study.review.wrapUp.start')"
          :disabled="!canWrapUp || undefined"
          data-testid="study-wrap-up"
          @click="session.wrapUp()"
        />
        <StudyMenuItem :icon="mdiKeyboardOutline" :text="t('study.review.shortcuts')" data-testid="study-shortcuts" @click="helping = true" />
        <StudyMenuItem v-if="status === 'card' && changeable" :icon="mdiCogOutline" :text="t('study.card.title')" data-testid="study-card-settings" @click="openChange" />
        <StudyMenuItem v-else :icon="mdiCogOutline" :text="t('study.nav.settings')" :to="localePath('/srs/settings')" data-testid="study-to-settings" />
        <template v-if="ankiCard">
          <StudyMenuItem :icon="mdiCardsOutline" :text="t('ankiDeck.settings')" :to="localePath('/srs/settings#anki')" data-testid="anki-deck-settings" />
          <p class="review__aside">{{ t('ankiDeck.review.edit') }}</p>
        </template>
        <template v-else-if="card && !card.kept">
          <hr class="nd-menu-divider" />
          <StudyMenuItem :icon="mdiTrashCanOutline" :text="t('study.review.remove')" danger data-testid="study-remove" @click="act('remove')" />
        </template>
      </template>

      <template #end>
        <StudyEndScreen
          :title="t(history.length > 0 ? 'study.end.title' : 'study.end.nothing')"
          :icon="unsent > 0 ? mdiCloudOffOutline : mdiCardsOutline"
          :pending="unsent"
        />
      </template>

      <template #notice>
        <p v-if="tooLate" class="review__notice" role="status" data-testid="anki-deck-too-late">{{ t('ankiDeck.review.tooLate') }}</p>
        <p v-else-if="message" class="review__notice" role="status" data-testid="study-message">{{ message }}</p>
        <!-- The card that goes says it to whoever sees it. -->
        <p v-else-if="actionMessage" class="sr-only" role="status" data-testid="study-did">{{ actionMessage }}</p>
        <i
          v-if="clock.bar.value"
          :key="clock.bar.value.id"
          class="review__time"
          :class="{ 'is-held': !clock.running.value, 'is-failing': revealed }"
          :style="{ animationDuration: `${clock.bar.value.seconds}s` }"
          aria-hidden="true"
          data-testid="study-timer"
        />
      </template>

      <template v-if="current && options && look">
        <StudyAnkiCard
          v-if="framedCard"
          :card="framedCard"
          :idle="!framed"
          :revealed="revealed && framed !== null"
          :label="cardLabel"
          :next="nextFramed"
          :reader="reader"
          :keys="keys"
          :drag="drag"
          :zoom="TEXT_SCALE[look.textSize]"
          @reveal="reveal"
          @play="audio.play"
          @answer="answer"
          @leave="leave"
        />
        <StudyTemplateCard
          v-if="chosen && drawnCard"
          :key="chosen"
          v-model:ours="ours"
          :template="chosen"
          :card="drawnCard"
          :idle="!template"
          :revealed="revealed && template !== null"
          :front="look.front"
          :hide-translation="look.hideTranslation"
          :dictionaries="look.dictionaries"
          :label="cardLabel"
          :next="nextToDraw"
          :keys="keys"
          :drag="drag"
          :zoom="TEXT_SCALE[look.textSize]"
          @reveal="reveal"
          @play="audio.play"
          @answer="answer"
        />

        <template v-if="card">
          <StudyReviewCard
            v-if="!framed && (!template || ours)"
            :key="card.key"
            :card="card"
            :revealed="revealed"
            :look="look"
            :playing="isPlaying"
            :heard="frontSounds.length > 0"
            :label="cardLabel"
            :drag="drag"
            @reveal="reveal"
            @play="replay"
            @word-play="audio.stop"
            @answer="answer"
            @search="openWord"
          />

          <StudySlippingHelp
            v-if="isHelped"
            :card="card"
            :busy="busy"
            @scene="openScenes"
            @note="openEdit(true)"
            @pause="act('suspend')"
            @dismiss="session.dismissHelp"
          />
        </template>
      </template>
    </StudySessionShell>
    <CommonFloatingWindow v-if="isChanging" v-model:folded="folded" data-review-aside data-testid="study-card-window" :title="t(part ? partName(part) : 'study.card.title')" :back="part !== null" @back="part = null" @close="wantsChange = false" @escape="stepBack">
      <StudyCardSettings ref="form" v-model:page="part" :profiles="profiles" :card="cardInSight" :fixed="typeof card?.deck !== 'number'" :unseen="!session.revealed.value" stays />
    </CommonFloatingWindow>

    <StudyEditCard :open="editing" :card="card" :at-note="atNote" :saving="saving" @close="editing = false" @save="saveEdit" />
    <StudyCardsScenePicker v-if="card" :open="picking" :card="card" :saving="saving" @close="picking = false" @choose="keepScene" />
    <StudyShortcuts :open="helping" :four-buttons="options?.buttons === 4" :keys="options?.keys" :anki="ankiCard ? 'there' : framed ? 'here' : undefined" :no-word="card !== null && isOfNoWord(card)" @close="helping = false" />
    <LazySearchModalContext v-if="context" :sentence="context" @close="closeContext" />
    <LazyPlayerAudioPlayer v-if="context" />
  </div>
</template>

<style scoped>
/* The window of the settings floats over the page. Only a phone on its side has nowhere to move it: there each has a half. */
@media (max-width: 1000px) and (max-height: 480px) {
  .review-page.is-changing:not(.is-folded) {
    padding-inline-end: calc(min(46vw, 400px) + 16px);
  }

  .review-page.is-changing:not(.is-folded) :deep(.review__grades) {
    display: none;
  }
}

/* Half of the widest ones is as narrow as a phone upright. */
@media (min-width: 761px) and (max-width: 1000px) and (max-height: 480px) {
  .review-page.is-changing:not(.is-folded) :deep(.study-front__word) {
    font-size: calc(56px * var(--card-text));
  }

  .review-page.is-changing:not(.is-folded) :deep(.study-back__headword) {
    font-size: calc(46px * var(--card-text));
  }

  .review-page.is-changing:not(.is-folded) :deep(.study-back__top) {
    grid-template-columns: minmax(0, 1fr);
  }
}

/* On a phone they are under it, and what is around the card leaves its room to them. */
@media (max-width: 760px) and (min-height: 481px) {
  .review-page.is-changing {
    display: flex;
    height: 100dvh;
    flex-direction: column;
    overflow: hidden;
  }

  .review-page.is-changing > :deep(.review) {
    width: 100%;
    height: auto;
    min-height: 0;
    flex: 1;
  }

  .review-page.is-changing :deep(:is(.review__bar, .review__notice, .review__grades)),
  .review-page.is-changing :deep(.review__body > :not(.review-card, .card-stage)) {
    display: none;
  }

  .review-page.is-changing :deep(.review__body) {
    justify-content: center;
    padding: 12px;
  }
}

/* The time there is to think, going away. */
.review__time {
  display: block;
  height: 3px;
  margin-bottom: 8px;
  border-radius: 999px;
  background: var(--ink-muted);
  transform-origin: left;
  animation: review-time linear forwards;
}

.review__time.is-failing {
  background: var(--accent);
}

.review__time.is-held {
  animation-play-state: paused;
}

.review__aside {
  padding: 8px 12px;
  font-size: 13px;
  line-height: 1.45;
  color: var(--ink-muted);
}

@keyframes review-time {
  to {
    transform: scaleX(0);
  }
}
</style>
